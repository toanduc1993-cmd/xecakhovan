const { round } = require('template-core').utils;

/**
 * Service layer for FIFO/FEFO inventory allocation.
 * Encapsulates the deduction logic so it can be tested independently
 * and reused across different inventory operations.
 *
 * Injected deps: linesModel, linesOutModel — the wh_inventory_line and
 * wh_inventory_line_out ORM model instances from the parent WhInventory.
 */
class InventoryAllocator {
    constructor({ linesModel, linesOutModel, log }) {
        this.linesModel = linesModel;
        this.linesOutModel = linesOutModel;
        this.log = log;
    }

    fifoKey(line, location) {
        return `whfifo:${line.owner}:${line.product}:${location}`;
    }

    /**
     * Fetch FEFO-ordered candidates (earliest expired_date first, then receive_date).
     * Only includes lines with qty_instock > 0 that were received before ship_date.
     */
    async fetchCandidates(line) {
        return this.linesModel.search(
            [
                ['owner', '=', line.owner],
                ['product', '=', line.product],
                ['qty_instock', '>=', 0.00001],
                ['location', '=', line.loc_from],
                ['receive_date', '<=', line.ship_date || new Date()],
            ],
            { orderBy: ['expired_date', 'receive_date', 'asc'] }
        );
    }

    /**
     * Update last_instock_date for source lines of a given out-line.
     * Called after ship commit to record when stock went to zero.
     */
    async updateSourceInstockDate(lineId, client) {
        return client.query({
            text: `UPDATE ${this.linesModel.tableName} SET
            updated_at=NOW(),
            last_instock_date= CASE
                WHEN qty_instock <= 0 THEN NOW()
                ELSE NOW() + INTERVAL '2000 year'
            END
            WHERE id IN (SELECT line_source FROM wh_inventory_line_out WHERE line = $1)`,
            values: [lineId],
        });
    }

    /**
     * FIFO/FEFO auto-allocation: deduct qty_approved from candidates in order.
     * Writes wh_inventory_line_out records for traceability.
     *
     * @param {object} line - inventory line with owner, product, qty_approved, loc_from, ship_date, id
     * @param {object} options - { _client, hold }
     */
    async allocate(line, options) {
        const candidates = await this.fetchCandidates(line);

        const updateSql = options.hold
            ? `UPDATE ${this.linesModel.tableName} SET qty_instock=qty_instock::NUMERIC - $1, updated_at=NOW() WHERE id=$2 RETURNING qty_instock as instock`
            : `UPDATE ${this.linesModel.tableName} SET qty_instock=qty_instock::NUMERIC - $1, updated_at=NOW(), last_instock_date= CASE WHEN qty_instock::NUMERIC - $1 <= 0 THEN NOW() ELSE last_instock_date END WHERE id=$2 RETURNING qty_instock as instock`;
        const roundSql = options.hold
            ? `UPDATE ${this.linesModel.tableName} SET qty_instock=0, updated_at=NOW() WHERE id=$1`
            : `UPDATE ${this.linesModel.tableName} SET qty_instock=0, last_instock_date=NOW(), updated_at=NOW() WHERE id=$1`;

        const totalInstock = candidates.reduce((t, l) => t + l.qty_instock, 0);
        if (totalInstock < line.qty_approved) {
            throw new Error('Số lượng tồn kho không đủ');
        }

        let remaining = line.qty_approved;
        for (const candidate of candidates) {
            let take = round(Math.min(candidate.qty_instock, remaining), 4);
            if (isNaN(take) || take == null || take === '' || take <= 0) {
                throw new Error('E1003 Invalid take number');
            }

            let result = await options._client.query({ text: updateSql, values: [take, candidate.id] });
            result = result.rows[0];
            if (!result) {
                throw new Error('E101: Có lỗi xảy ra, vui lòng thử lại sau.');
            }

            if (result.instock !== 0 && Math.abs(result.instock) <= 0.00001) {
                await options._client.query({ text: roundSql, values: [candidate.id] });
                result.instock = 0;
            }

            if (result.instock < 0) {
                let change = round(result.instock, 4);
                for (let i = 0; i < 3; i++) {
                    const retryRs = await options._client.query({ text: updateSql, values: [change, candidate.id] });
                    take += change;
                    change = retryRs.rows[0].instock;
                    if (change >= 0) break;
                }
                if (change < 0) {
                    throw new Error('E1002 Có lỗi khi xuất kho. Vui lòng thử lại');
                }
            }

            if (isNaN(take) || take == null || take === '') {
                throw new Error('E1003 Invalid take number');
            }

            await this.linesOutModel.write({ line: line.id, line_source: candidate.id, quantity: take, batch_id: candidate.batch_id }, options);

            remaining = round(remaining - take, 4);
            if (remaining <= 0) break;
        }

        if (remaining > 0) {
            this.log.error({ line, remaining }, 'Số lượng tồn không đủ sau khi bắt đầu');
            throw new Error('E1001 Số lượng tồn kho không đủ. PID: ' + line.product);
        }

        return true;
    }

    /**
     * Manual allocation: deduct from pre-selected source lines (_allocated).
     * Validates owner/product match and receive_date before product.
     *
     * @param {object} line - line with _allocated: [{id, qty_select}], qty_approved, owner, product, ship_date, id
     * @param {object} options - { _client, hold }
     */
    async allocateManual(line, options) {
        const { _allocated } = line;
        const total = round(_allocated.reduce((s, i) => s + i.qty_select, 0), 4);
        if (total !== line.qty_approved) {
            throw new Error('E101: Bad data');
        }

        const sql = options.hold
            ? `UPDATE ${this.linesModel.tableName} SET qty_instock=qty_instock::NUMERIC - $1, updated_at=NOW() WHERE id=$2 RETURNING qty_instock as instock`
            : `UPDATE ${this.linesModel.tableName} SET qty_instock=qty_instock::NUMERIC - $1, updated_at=NOW(), last_instock_date= CASE WHEN qty_instock::NUMERIC - $1 <= 0 THEN NOW() ELSE last_instock_date END WHERE id=$2 RETURNING qty_instock as instock`;

        for (const sl of _allocated) {
            const source = await this.linesModel.findById(sl.id, options);
            if (source.owner !== line.owner) throw new Error('Không thể xuất hàng của chủ hàng khác');
            if (source.product !== line.product) {
                this.log.error('Sản phẩm nguồn khác sản phẩm xuất');
                throw new Error('Dữ liệu không hợp lệ');
            }
            if (line.ship_date && source.receive_date > line.ship_date) {
                throw new Error('Không thể xuất trước khi nhập kho');
            }

            let result = await options._client.query({ text: sql, values: [sl.qty_select, sl.id] });
            await this.linesOutModel.write({ line: line.id, line_source: sl.id, quantity: sl.qty_select, batch_id: source.batch_id }, options);
            result = result.rows[0];
            if (result.instock < 0) {
                throw new Error('Không thể xuất vượt giới hạn');
            }
        }

        return { candidates: _allocated };
    }
}

module.exports = InventoryAllocator;
