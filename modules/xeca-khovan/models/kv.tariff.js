const crypto = require('crypto');
const {Model, DATATYPES} = require('template-core').models;
const {withSchema} = require('../lib/schema');
const auth = require('../auth');
const {KvError, CODES} = require('../lib/errors');
const {normalizeDates} = require('../lib/dates');
const required = true;

const RELATIONS = {BTCOM: 'btcom_xeca', PARTNER: 'xeca_partner'};

/**
 * kv.tariff — bảng giá có hiệu lực (YCBS-01 §6.2, SPEC-ycbs01 §7.2). Quản trị sửa; mọi lần sửa ghi audit log.
 * Giá BTCOM → XECA chỉ người có kv_price_btcom thấy; giá XECA → đối tác chỉ người có kv_price_partner thấy.
 * party: id chủ hàng (btcom_xeca) hoặc tên đối tác (xeca_partner); rỗng = áp cho mọi bên.
 */
class KvTariff extends Model {
    constructor(db){
        super('kv_tariff', {
            id: {pk: true, datatype: 'UUID', label: 'ID'},
            relation: {datatype: 'VARCHAR(20)', required, label: 'Quan hệ'},
            party: {datatype: DATATYPES.SHORT_STRING, label: 'Chủ hàng / đối tác'},
            price_per_kg: {datatype: 'NUMERIC(15,2)', required, label: 'Đơn giá (đồng/kg, gồm VAT)'},
            valid_from: {datatype: DATATYPES.DATE, required, label: 'Hiệu lực từ'},
            valid_to: {datatype: DATATYPES.DATE, label: 'Hiệu lực đến'},
            created_by: {datatype: DATATYPES.SHORT_STRING, label: 'Người tạo'},
        }, db);
    }

    permissions(){
        return {read: true, list: true, save: auth.TARIFF.id};
    }

    _visibleRelations(){
        const can = p => this.db.app.auth.user_can(this.user, p);
        return [can(auth.PRICE_BTCOM.id) && RELATIONS.BTCOM, can(auth.PRICE_PARTNER.id) && RELATIONS.PARTNER].filter(Boolean);
    }

    async search(domains = [], options = {}){
        const rel = this._visibleRelations();
        if (!rel.length) return [];
        const rows = await super.search(domains.concat([['kv_tariff.relation', 'IN', rel]]), options);
        // Cột DATE: không để pg đổi thành nửa đêm giờ máy (lệch UTC).
        return rows.map(r => normalizeDates(r, ['valid_from', 'valid_to']));
    }

    async list(){
        return this.search([], {orderBy: ['valid_from', 'DESC'], limit: 200});
    }

    /** Thêm / sửa một dòng giá. Kiểm khoảng hiệu lực không chồng lấn trong cùng (relation, party). */
    async save(data){
        const d = Object.assign({}, data);
        if (!Object.values(RELATIONS).includes(d.relation)) throw new KvError(CODES.VALIDATION, 'Quan hệ không hợp lệ');
        const price = Number(d.price_per_kg);
        if (!(price > 0)) throw new KvError(CODES.VALIDATION, 'Đơn giá phải > 0');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d.valid_from || ''))) throw new KvError(CODES.VALIDATION, 'Thiếu ngày hiệu lực từ');
        if (d.valid_to && String(d.valid_to) < String(d.valid_from)) throw new KvError(CODES.VALIDATION, 'Ngày đến trước ngày từ');
        const id = d.id || crypto.randomUUID();
        const before = d.id ? (await this.pool.query('SELECT * FROM kv_tariff WHERE id = $1', [d.id])).rows[0] || null : null;
        const overlap = await this.pool.query(
            `SELECT 1 FROM kv_tariff WHERE relation = $1 AND COALESCE(party, '') = COALESCE($2, '') AND id <> $3
               AND valid_from <= COALESCE($5::date, 'infinity'::date) AND COALESCE(valid_to, 'infinity'::date) >= $4::date LIMIT 1`,
            [d.relation, d.party || null, id, d.valid_from, d.valid_to || null]);
        if (overlap.rowCount) throw new KvError(CODES.VALIDATION, 'Khoảng hiệu lực chồng lên dòng giá khác cùng quan hệ');
        await this.pool.query(
            `INSERT INTO kv_tariff (id, relation, party, price_per_kg, valid_from, valid_to, created_by, created_at, updated_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,NOW(),NOW())
             ON CONFLICT (id) DO UPDATE SET relation=$2, party=$3, price_per_kg=$4, valid_from=$5, valid_to=$6, updated_at=NOW()`,
            [id, d.relation, d.party || null, price, d.valid_from, d.valid_to || null, this.user && this.user.username]);
        await this.db.log(this.user && this.user.username, before ? 'Sửa bảng giá' : 'Thêm bảng giá', 'kv.tariff',
            {id, before, after: {relation: d.relation, party: d.party || null, price_per_kg: price, valid_from: d.valid_from, valid_to: d.valid_to || null}});
        return {id};
    }

    async write(){
        throw new KvError(CODES.VALIDATION, 'Dùng kv.tariff.save');
    }
}

KvTariff.RELATIONS = RELATIONS;
module.exports = withSchema(KvTariff);
