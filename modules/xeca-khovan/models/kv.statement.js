const {Model, DATATYPES} = require('template-core').models;
const {withSchema} = require('../lib/schema');
const auth = require('../auth');
const billing = require('../lib/billing');
const {KvError, CODES} = require('../lib/errors');
const required = true;

/**
 * kv.statement — bảng kê tháng (YCBS-01 §6.4, SPEC-ycbs01 §7.4): XECA – BTCOM (relation btcom_xeca) và XECA – đối tác
 * (xeca_partner). Đọc số liệu qua materialized view kv_mv_charge_month. Đã chốt thì không sửa.
 */
class KvStatement extends Model {
    constructor(db){
        super('kv_statement', {
            id: {pk: true, datatype: 'UUID', label: 'ID'},
            relation: {datatype: 'VARCHAR(20)', required, label: 'Quan hệ'},
            party: {datatype: DATATYPES.SHORT_STRING, label: 'Chủ hàng / đối tác'},
            period: {datatype: 'VARCHAR(7)', required, label: 'Kỳ (YYYY-MM)'},
            status: {datatype: 'VARCHAR(20)', required, label: 'Trạng thái'},
            total: {datatype: 'NUMERIC(15,2)', label: 'Tổng tiền'},
            total_kg: {datatype: 'NUMERIC(13,1)', label: 'Tổng kg'},
            closed_at: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Chốt lúc'},
            closed_by: {datatype: DATATYPES.SHORT_STRING, label: 'Người chốt'},
            responded_at: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Bên kia phản hồi lúc'},
        }, db);
        this._unique = ['relation', 'party', 'period'];
    }

    permissions(){
        return {read: true, list: true, lines: true, close: auth.BILLING.id, confirm: true, feedback: true, adjust: auth.BILLING.id};
    }

    _relations(){
        const can = p => this.db.app.auth.user_can(this.user, p);
        if (can(auth.BILLING.id)) return Object.values(billing.RELATIONS);
        return [can(auth.STATEMENT_BTCOM.id) && billing.RELATIONS.BTCOM, can(auth.STATEMENT_PARTNER.id) && billing.RELATIONS.PARTNER].filter(Boolean);
    }

    async search(domains = [], options = {}){
        const rel = this._relations();
        if (!rel.length) return [];
        return super.search(domains.concat([['kv_statement.relation', 'IN', rel]]), options);
    }

    async list(){
        return this.search([], {orderBy: ['period', 'DESC'], limit: 100});
    }

    async _visible(id){
        const rows = await this.search([['kv_statement.id', '=', id]], {limit: 1});
        if (!rows.length) throw new KvError(CODES.NOT_FOUND);
        return rows[0];
    }

    /** Dòng của bảng kê (lượt phí + phần thông tin) và phản hồi. */
    async lines(id){
        const st = await this._visible(id);
        return billing.statementLines(this.pool, st);
    }

    /** Đối soát chốt bảng kê (draft -> closed). */
    async close(id){
        const st = await this._visible(id);
        return billing.closeStatement(this.db, st, this.user);
    }

    /** Bên kia xác nhận toàn bộ bảng kê. */
    async confirm(id){
        const st = await this._visible(id);
        this._assertCounterpart(st);
        return billing.respond(this.db, st, this.user, {status: 'confirmed'});
    }

    /** Bên kia phản hồi từng dòng: [{charge, status: 'agree'|'dispute', note}]. */
    async feedback(id, items){
        const st = await this._visible(id);
        this._assertCounterpart(st);
        return billing.respond(this.db, st, this.user, {status: 'disputed', items: Array.isArray(items) ? items : []});
    }

    /** Đối soát ghi dòng điều chỉnh vào kỳ đang mở. */
    async adjust(data){
        return billing.addAdjustment(this.db, this.user, data || {});
    }

    _assertCounterpart(st){
        const can = p => this.db.app.auth.user_can(this.user, p);
        const perm = st.relation === billing.RELATIONS.BTCOM ? auth.STATEMENT_BTCOM.id : auth.STATEMENT_PARTNER.id;
        if (!can(perm)) throw new KvError(CODES.FORBIDDEN_ROLE, 'Không có quyền xác nhận bảng kê này');
    }

    async write(){
        throw new KvError(CODES.VALIDATION, 'kv.statement chỉ ghi qua lib/billing.js');
    }
}

module.exports = withSchema(KvStatement);
