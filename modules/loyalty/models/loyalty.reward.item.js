const core = require('template-core');
const { DATATYPES, Model } = core.models;

const auth = require('../auth');

class LoyaltyRewardItem extends Model {
    constructor(db) {
        super('loyalty_reward_item', {
            id:          { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            owner:       { datatype: DATATYPES.INTEGER, required: true,
                           relationship: { model: 'wh.storer', ondelete: 'CASCADE' },
                           label: 'Chủ hàng' },
            point_type:  { datatype: DATATYPES.INTEGER, required: true,
                           relationship: { model: 'loyalty.point.type', ondelete: 'RESTRICT' },
                           label: 'Loại điểm' },
            name:        { datatype: DATATYPES.STRING, label: 'Tên quà/combo' },
            // Cột product/unit/quantity là legacy (quà 1 SP cũ). Quà mới dùng bảng con
            // loyalty.reward.item.product (combo nhiều SP) → các cột này nullable.
            product:     { datatype: DATATYPES.INTEGER,
                           relationship: { model: 'product', ondelete: 'RESTRICT' },
                           label: 'Sản phẩm' },
            unit:        { datatype: DATATYPES.INTEGER,
                           relationship: { model: 'res.unit', ondelete: 'RESTRICT' },
                           label: 'Đơn vị tính' },
            quantity:    { datatype: DATATYPES.DECIMAL, default: '1', label: 'Số lượng' },
            point_cost:  { datatype: DATATYPES.DECIMAL, required: true, label: 'Số điểm đổi' },
            active:      { datatype: DATATYPES.BOOLEAN, required: true, default: 'true', label: 'Áp dụng' },
            ordering:    { datatype: DATATYPES.SMALLINT, default: '0', label: 'Thứ tự' },
            notes:       { datatype: DATATYPES.STRING, label: 'Ghi chú' },
            deleted_at:  { datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày xóa' },
        }, db);
        this._query_search_fields = ['name', 'notes'];
    }

    permissions() {
        return {
            read:   auth.VIEW.id,
            write:  auth.REWARD_MANAGE.id,
            // Xóa quà cần quyền riêng "Xóa quà" (loyalty_reward_delete). Super admin vẫn bỏ qua.
            delete: auth.REWARD_DELETE.id,
        };
    }

    async write(args, options) {
        const StorerUser = this.db.getModel('wh.storer.user');
        if (!(await StorerUser.has_access(args.owner))) {
            throw new Error('Không có quyền với chủ hàng này');
        }
        if (!(parseFloat(args.point_cost) > 0)) {
            throw new Error('Số điểm đổi phải lớn hơn 0');
        }

        // Danh sách sản phẩm combo: từ args.products, hoặc legacy 1 SP.
        let products = Array.isArray(args.products) ? args.products : null;
        if (!products && args.product) {
            products = [{ product: args.product, unit: args.unit, quantity: args.quantity }];
        }
        if (products) {
            products = products.filter(p => p && p.product);
            if (!products.length) throw new Error('Quà phải có ít nhất 1 sản phẩm');
            for (const p of products) {
                if (!(parseFloat(p.quantity) > 0)) throw new Error('Số lượng sản phẩm phải lớn hơn 0');
            }
            // Giữ cột legacy product/unit/quantity = SP đầu combo → thỏa NOT NULL của bảng
            // cũ mà KHÔNG cần sync schema; combo đầy đủ nằm ở bảng con.
            args.product = products[0].product;
            args.unit = products[0].unit || null;
            args.quantity = parseFloat(products[0].quantity) || 1;
        }

        const ItemProduct = this.db.getModel('loyalty.reward.item.product');
        const client = await this.pool.connect();
        try {
            await client.query('BEGIN');
            const model = await super.write(args, { ...(options || {}), _client: client });

            if (products) {
                const existing = await ItemProduct._search([['reward_item', '=', model.id]], { _client: client });
                const incomingIds = new Set(products.filter(p => p.id).map(p => p.id));
                for (const e of existing) {
                    if (!incomingIds.has(e.id)) {
                        await ItemProduct.remove([['id', '=', e.id]], { _client: client });
                    }
                }
                let i = 0;
                for (const p of products) {
                    await ItemProduct.write({
                        id: p.id || undefined,
                        reward_item: model.id,
                        product: p.product,
                        unit: p.unit || null,
                        quantity: parseFloat(p.quantity) || 1,
                        ordering: p.ordering != null ? p.ordering : i++,
                    }, { _client: client });
                }
            }

            await client.query('COMMIT');
            client.emit('committed');
            return model;
        } catch (e) {
            await client.query('ROLLBACK');
            throw e;
        } finally {
            client.release();
        }
    }

    async remove(domains, options) {
        const records = await this._search(domains, {});
        const client = (options && options._client) || null;
        for (const r of records) {
            const opts = client ? { _client: client } : {};
            await this._write({ id: r.id, deleted_at: new Date(), active: false }, opts);
        }
        // ctrl.delete kiểm result.rowCount → phải trả object có rowCount (không phải số).
        return { rowCount: records.length };
    }

    async search(domains, opts) {
        if (!this._user_can(auth.ALL_STORER)) {
            const SU = this.db.getModel('wh.storer.user');
            const my = await SU.search([['party', '=', this.user.party_id]]);
            if (Array.isArray(domains)) {
                domains.unshift(['owner', 'IN', my.map(s => s.storer)]);
            }
        }
        if (Array.isArray(domains)) {
            domains.unshift(['deleted_at', '=', 'NULL']);
        }
        return this._search(domains, opts, {});
    }

    async read(domains, opts) {
        const records = await this.search(domains, opts);
        const ItemProduct = this.db.getModel('loyalty.reward.item.product');
        for (const record of records) {
            record.products = await ItemProduct.search([['reward_item', '=', record.id]], {
                includes: ['product', 'unit'],
                fields: ['*', 'product.name', 'product.code', 'unit.name'],
                orderBy: ['ordering', 'asc', 'id', 'asc'],
            });
        }
        return records;
    }
}

module.exports = LoyaltyRewardItem;
