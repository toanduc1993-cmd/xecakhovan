const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');

/**
 * bt.region.price — Model QUẢN TRỊ bảng giá (khu vực × nhóm) cho web admin btnet.
 * Backed trên bt_region_group_price nhưng có search JOIN (hiện tên KV/nhóm/bảng giá) — TÁCH khỏi
 * model nội bộ `bt.region.group.price` (giữ base search cho member_context.resolvePricing).
 * KHÔNG tạo cơ chế giá mới: chỉ trỏ (khu vực, nhóm) → sale_price sẵn có, hiệu lực theo thời gian.
 */
const COL_MAP = { region_name: 'r.name', group_name: 'g.name', price_name: 's.name' };

function idOf(v) {
    if (v && typeof v === 'object') return v.id != null ? v.id : null;
    return v === '' || v === undefined ? null : v;
}

class BtRegionPrice extends Model {
    constructor(db) {
        super('bt_region_group_price', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            region_id: { datatype: DATATYPES.INTEGER, label: 'Khu vực', relationship: { model: 'bt.region' } },
            group_id: { datatype: DATATYPES.INTEGER, label: 'Nhóm', relationship: { model: 'sale.customer.group' } },
            sale_price_id: { datatype: DATATYPES.INTEGER, label: 'Bảng giá', relationship: { model: 'sale.price' } },
            from_date: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Hiệu lực từ' },
            to_date: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Hiệu lực đến' },
        }, db);
    }

    // FACADE quản trị (search JOIN hiện tên KV/nhóm/bảng giá) — KHÔNG sở hữu DDL.
    // bt.region.group.price là chủ schema duy nhất của bt_region_group_price.
    // Vô hiệu hoá schema-sync để tránh 2 model tranh nhau ALTER cùng 1 bảng (chống DROP
    // cột khi schema facade lệch — cùng lỗi bt.member.js). DML (write/super.write) không đổi.
    async _drop() {}
    async _create_table() {}
    async sync() {}
    async init() {}

    permissions() {
        return {
            read: auth.MANAGE.id,
            search: auth.MANAGE.id,
            write: auth.MANAGE.id,
            count: auth.MANAGE.id,
            remove: auth.MANAGE.id,
            get_fields: auth.MANAGE.id,
        };
    }

    _build_where(domains, options) {
        const conds = [];
        const params = [];
        for (const d of (Array.isArray(domains) ? domains : [])) {
            if (!Array.isArray(d) || d.length < 3) continue;
            const [field, op, val] = d;
            const col = COL_MAP[field];
            if (!col) continue;
            const o = String(op).toLowerCase();
            if (o === 'ilike' || o === 'like') { params.push('%' + val + '%'); conds.push(`${col} ILIKE $${params.length}`); }
            else if (o === '=') { params.push(val); conds.push(`${col} = $${params.length}`); }
        }
        const q = (options && options.q ? String(options.q) : '').trim();
        if (q) { params.push('%' + q + '%'); conds.push(`(r.name ILIKE $${params.length} OR g.name ILIKE $${params.length} OR s.name ILIKE $${params.length})`); }
        return { where: conds.length ? 'WHERE ' + conds.join(' AND ') : '', params };
    }

    async search(domains, options = {}) {
        const limit = Math.min(Number(options.limit) || 200, 500);
        const offset = Number(options.offset) || 0;
        const { where, params } = this._build_where(domains, options);
        params.push(limit, offset);
        const sql = `
            SELECT p.id, p.region_id, r.name AS region_name,
                   p.group_id, g.name AS group_name,
                   p.sale_price_id, s.name AS price_name,
                   p.from_date, p.to_date
            FROM bt_region_group_price p
            JOIN bt_region r ON r.id = p.region_id
            JOIN sale_customer_group g ON g.id = p.group_id
            JOIN sale_price s ON s.id = p.sale_price_id
            ${where}
            ORDER BY p.id DESC
            LIMIT $${params.length - 1} OFFSET $${params.length}`;
        const res = await this.pool.query(sql, params);
        return res.rows;
    }

    async count(domains, options = {}) {
        const { where, params } = this._build_where(domains, options);
        const sql = `
            SELECT COUNT(*)::int AS n
            FROM bt_region_group_price p
            JOIN bt_region r ON r.id = p.region_id
            JOIN sale_customer_group g ON g.id = p.group_id
            JOIN sale_price s ON s.id = p.sale_price_id
            ${where}`;
        const res = await this.pool.query(sql, params);
        return res.rows[0] ? res.rows[0].n : 0;
    }

    /** Coerce id (model-select) + default from_date; còn lại dùng base write. */
    async write(args) {
        const region_id = idOf(args.region_id);
        const group_id = idOf(args.group_id);
        const sale_price_id = idOf(args.sale_price_id);
        if (!args.id) {
            if (!region_id) throw new Error('Thiếu khu vực');
            if (!group_id) throw new Error('Thiếu nhóm');
            if (!sale_price_id) throw new Error('Thiếu bảng giá');
        }
        const clean = { region_id, group_id, sale_price_id };
        if (args.id) clean.id = args.id;
        clean.from_date = args.from_date ? args.from_date : new Date();
        clean.to_date = args.to_date ? args.to_date : null;
        // Bỏ field null (base validate coi null = xóa) ở bản cập nhật khi không đổi.
        Object.keys(clean).forEach((k) => { if (clean[k] == null && k !== 'to_date') delete clean[k]; });
        return super.write(clean);
    }
}

module.exports = BtRegionPrice;
