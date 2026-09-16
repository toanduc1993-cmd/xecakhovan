const core = require('template-core');
const { DATATYPES, Model } = core.models;

const auth = require('../auth');
const { is_rank } = require('./const');

// TZ nghiệp vụ cố định (Asia/Ho_Chi_Minh, không DST). Dùng để dựng mốc đầu/cuối ngày
// ĐỘC LẬP với TZ của tiến trình server (lab chạy UTC) — tránh lệch -1 ngày.
const ICT_OFFSET_MS = 7 * 60 * 60 * 1000;

/**
 * Diễn giải `v` theo lịch +07 và trả mốc đầu ngày (end=false) hoặc cuối ngày (end=true)
 * của ngày đó, dưới dạng Date (instant). NULL/không hợp lệ → null.
 * VD client gửi 30/6 (local-midnight = ...T17:00Z) → xem ở +07 là 30/6 →
 *   đầu ngày = 2026-06-30T00:00:00+07, cuối ngày = 2026-06-30T23:59:59.999+07.
 */
function ictDayBoundary(v, end) {
    if (!v) return null;
    const t = new Date(v).getTime();
    if (Number.isNaN(t)) return null;
    const wall = new Date(t + ICT_OFFSET_MS); // các trường UTC giờ = giờ treo +07
    const ms = end
        ? Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate(), 23, 59, 59, 999)
        : Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate(), 0, 0, 0, 0);
    return new Date(ms - ICT_OFFSET_MS);
}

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
            // Thời gian áp dụng (tuỳ chọn). NULL = không giới hạn đầu/cuối.
            // valid_from chuẩn hoá về đầu ngày, valid_to về cuối ngày → bao trùm trọn 2 mốc.
            valid_from:  { datatype: DATATYPES.TIMESTAMPTZ, label: 'Áp dụng từ ngày' },
            valid_to:    { datatype: DATATYPES.TIMESTAMPTZ, label: 'Áp dụng đến ngày' },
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
        if (args.point_type) {
            const PointType = this.db.getModel('loyalty.point.type');
            const pt = await PointType.findById(args.point_type);
            if (is_rank(pt)) {
                throw new Error('Không đổi quà được bằng điểm xét hạng');
            }
        }

        // Thời gian áp dụng: chuẩn hoá theo lịch +07 → valid_from đầu ngày, valid_to cuối ngày
        // (bao trùm trọn 2 mốc). NULL/rỗng = không giới hạn. valid_to phải >= valid_from.
        args.valid_from = ictDayBoundary(args.valid_from, false);
        args.valid_to = ictDayBoundary(args.valid_to, true);
        if (args.valid_from && args.valid_to && args.valid_to < args.valid_from) {
            throw new Error('Ngày kết thúc áp dụng phải sau ngày bắt đầu');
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
        const PolicyReward = this.db.getModel('loyalty.spend.policy.reward');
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

            // Sync bridge policies (specific_rewards). Nếu args.policies KHÔNG truyền → giữ nguyên.
            if (Array.isArray(args.policies)) {
                const existing = await PolicyReward._search([['reward_item', '=', model.id]], { _client: client });
                const incoming = new Set(args.policies.map(p => Number(p)).filter(Boolean));
                for (const e of existing) {
                    if (!incoming.has(Number(e.policy))) {
                        await PolicyReward.remove([['id', '=', e.id]], { _client: client });
                    }
                }
                const existingSet = new Set(existing.map(e => Number(e.policy)));
                for (const pid of incoming) {
                    if (!existingSet.has(pid)) {
                        await PolicyReward.write({ policy: pid, reward_item: model.id }, { _client: client });
                    }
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

    /**
     * Các token domain (prefix-notation, toán tử '|') lọc quà ĐANG hiệu lực tại `now`:
     *   (valid_from IS NULL OR valid_from <= now) AND (valid_to IS NULL OR valid_to >= now).
     * Trả mảng phẳng để spread vào domains của search — các token được AND ở top-level.
     */
    effective_domains(now = new Date()) {
        const iso = now instanceof Date ? now.toISOString() : now;
        return [
            '|', ['valid_from', '=', 'NULL'], ['valid_from', '<=', iso],
            '|', ['valid_to', '=', 'NULL'], ['valid_to', '>=', iso],
        ];
    }

    /**
     * Quà có đang trong thời gian áp dụng tại `now` không.
     * valid_from/valid_to NULL = không giới hạn đầu/cuối. Dùng phía server cho 1 bản ghi
     * (preview/redeem) — không cho đổi bảng quà ngoài thời gian áp dụng.
     */
    is_effective(item, now = new Date()) {
        const t = now instanceof Date ? now.getTime() : new Date(now).getTime();
        if (item.valid_from && new Date(item.valid_from).getTime() > t) return false;
        if (item.valid_to && new Date(item.valid_to).getTime() < t) return false;
        return true;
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
        const PolicyReward = this.db.getModel('loyalty.spend.policy.reward');
        for (const record of records) {
            record.products = await ItemProduct.search([['reward_item', '=', record.id]], {
                includes: ['product', 'unit'],
                fields: ['*', 'product.name', 'product.code', 'unit.name'],
                orderBy: ['ordering', 'asc', 'id', 'asc'],
            });
            const bridges = await PolicyReward.search([['reward_item', '=', record.id]], {
                includes: ['policy'],
                fields: ['*', 'policy.name'],
            });
            record.policies = bridges.map(b => Number(b.policy));
        }
        return records;
    }
}

LoyaltyRewardItem.ictDayBoundary = ictDayBoundary; // expose cho test

module.exports = LoyaltyRewardItem;
