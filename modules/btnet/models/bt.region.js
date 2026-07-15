const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const required = true;

/**
 * bt.region — Khu vực/tỉnh triển khai App Member (ADR-0002). storer_id = owner đơn hàng,
 * warehouse_id = kho phục vụ tồn theo tỉnh. Nạp/duyệt qua web admin hoặc ETL từ ERP/DMS.
 *
 * Dùng CUSTOM search/count (raw SQL) như bt.region.price/bt.member.admin — base search bị grid
 * bơm options.fields cột quan hệ (storer/warehouse) gây lỗi SQL → "Tổng 0".
 */
const COL_MAP = { code: 'r.code', name: 'r.name', status: 'r.status' };

function idOf(v) {
    if (v && typeof v === 'object') return v.id != null ? v.id : null;
    return v === '' || v === undefined ? null : v;
}

class BtRegion extends Model {
    constructor(db) {
        super('bt_region', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            code: { datatype: DATATYPES.SHORT_STRING, required, label: 'Mã khu vực' },
            name: { datatype: DATATYPES.STRING, required, label: 'Tên khu vực' },
            storer_id: { datatype: DATATYPES.INTEGER, label: 'Chủ hàng (owner)', relationship: { model: 'wh.storer' } },
            warehouse_id: { datatype: DATATYPES.INTEGER, label: 'Kho', relationship: { model: 'wh.warehouse' } },
            status: { datatype: DATATYPES.SHORT_STRING, label: 'Trạng thái' },
            external_id: { datatype: DATATYPES.SHORT_STRING, label: 'ID nguồn' },
        }, db);
    }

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
            const col = COL_MAP[String(field).replace('bt_region.', '')];
            if (!col) continue;
            const o = String(op).toLowerCase();
            if (o === 'ilike' || o === 'like') { params.push('%' + val + '%'); conds.push(`${col} ILIKE $${params.length}`); }
            else if (o === '=') { params.push(val); conds.push(`${col} = $${params.length}`); }
        }
        const q = (options && options.q ? String(options.q) : '').trim();
        if (q) { params.push('%' + q + '%'); conds.push(`(r.code ILIKE $${params.length} OR r.name ILIKE $${params.length})`); }
        return { where: conds.length ? 'WHERE ' + conds.join(' AND ') : '', params };
    }

    async search(domains, options = {}) {
        const limit = Math.min(Number(options.limit) || 200, 500);
        const offset = Number(options.offset) || 0;
        const { where, params } = this._build_where(domains, options);
        params.push(limit, offset);
        const sql = `
            SELECT r.id, r.code, r.name, r.status, r.storer_id, r.warehouse_id, r.external_id,
                   s.name AS storer_name, w.name AS warehouse_name
            FROM bt_region r
            LEFT JOIN wh_storer s ON s.id = r.storer_id
            LEFT JOIN wh_warehouse w ON w.id = r.warehouse_id
            ${where}
            ORDER BY r.code
            LIMIT $${params.length - 1} OFFSET $${params.length}`;
        const res = await this.pool.query(sql, params);
        return res.rows;
    }

    async count(domains, options = {}) {
        const { where, params } = this._build_where(domains, options);
        const res = await this.pool.query(`SELECT COUNT(*)::int AS n FROM bt_region r ${where}`, params);
        return res.rows[0] ? res.rows[0].n : 0;
    }

    /** Coerce id (model-select có thể trả object) + default trạng thái; còn lại base write. */
    async write(args) {
        const clean = Object.assign({}, args, {
            storer_id: idOf(args.storer_id),
            warehouse_id: idOf(args.warehouse_id),
        });
        if (!args.id && !clean.status) clean.status = 'active';
        // bỏ field null để base validate không coi là xóa cột (giữ giá trị cũ khi cập nhật)
        Object.keys(clean).forEach((k) => { if (clean[k] == null) delete clean[k]; });
        return super.write(clean);
    }
}

module.exports = BtRegion;
