const {Model, DATATYPES} = require('template-core').models;
const {withSchema} = require('../lib/schema');
const auth = require('../auth');
const billing = require('../lib/billing');
const scopeLib = require('../lib/statement-scope');
const exporter = require('../lib/statement-export');
const {KvError, CODES} = require('../lib/errors');
const required = true;

/**
 * kv.statement — bảng kê tháng (YCBS-01 §6.4, SPEC-ycbs01 §7.4; YCBS-03 gói B): XECA – BTCOM (relation btcom_xeca) và
 * XECA – đối tác (xeca_partner). Đọc số liệu qua materialized view kv_mv_charge_month. Đã chốt thì không sửa.
 * Phạm vi xem theo từng bên (lib/statement-scope.js): mọi phương thức đi qua search() / _visible().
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
        return {read: true, list: true, summary: true, lines: true, export_xlsx: true, close: auth.BILLING.id, confirm: true,
            feedback: true, adjust: auth.BILLING.id};
    }

    _can(p){
        return this.db.app.auth.user_can(this.user, p);
    }

    /** Phạm vi của người đang gọi; lưu tạm theo đúng đối tượng người dùng (model dùng chung không lẫn phạm vi). */
    async _scope(){
        if (!this.__scope || this.__scopeUser !== this.user){
            this.__scope = await scopeLib.loadScope(this.pool, this.user, p => this._can(p));
            this.__scopeUser = this.user;
        }
        return this.__scope;
    }

    async search(domains = [], options = {}){
        const scope = await this._scope();
        return super.search(domains.concat(scopeLib.scopeDomains(scope)), options);
    }

    async list(){
        return this.search([], {orderBy: ['period', 'DESC'], limit: 100});
    }

    /** Tên hiển thị của bên: chủ hàng -> tên wh_storer; đối tác -> tên đối tác; rỗng -> "Chưa xác định …". */
    async _partyNames(rows){
        const ids = [...new Set(rows.filter(s => s.relation === billing.RELATIONS.BTCOM && /^\d+$/.test(String(s.party || '')))
            .map(s => Number(s.party)))];
        const names = new Map();
        if (ids.length){
            for (const r of (await this.pool.query('SELECT id, name FROM wh_storer WHERE id = ANY($1::int[])', [ids])).rows){
                names.set(String(r.id), r.name);
            }
        }
        return rows.map(s => Object.assign({}, s, {party_name: s.party
            ? (s.relation === billing.RELATIONS.BTCOM ? names.get(String(s.party)) || s.party : s.party)
            : (s.relation === billing.RELATIONS.PARTNER ? 'Chưa xác định đối tác' : 'Chưa xác định chủ hàng')}));
    }

    /** Màn hình Bảng kê tháng: kỳ hiện tại (giờ Việt Nam) + danh sách bảng kê trong phạm vi. */
    async summary(){
        const current = billing.vnPeriod(new Date());
        // can: nút người xem được bấm (chốt / xác nhận / khiếu nại) — màn hình chỉ hiện theo đây (lib/statement-scope.js statementActions).
        const statements = (await this._partyNames(await this.list()))
            .map(s => Object.assign(s, {can: scopeLib.statementActions(s, p => this._can(p), current)}));
        return {current_period: current, current_period_text: billing.periodText(current), statements};
    }

    async _visible(id){
        const rows = await this.search([['kv_statement.id', '=', id]], {limit: 1});
        if (!rows.length) throw new KvError(CODES.NOT_FOUND);
        return rows[0];
    }

    /**
     * Dòng của bảng kê (lượt phí đã lọc + dòng tổng + phần thông tin) và phản hồi. filters: {from, to, kind, q}.
     * Kèm columns / rows dựng bằng đúng hàm của tệp Excel (lib/statement-export.js) -> màn hình và tệp cùng cột, cùng giá trị.
     */
    async lines(id, filters){
        const st = (await this._partyNames([await this._visible(id)]))[0];
        const detail = await billing.statementLines(this.pool, st, filters);
        return Object.assign(detail, {
            columns: exporter.columnsFor(detail.packs_enabled).map(c => ({key: c.key, label: c.label, numeric: !!c.format})),
            rows: detail.lines.map(l => Object.assign(exporter.rowOf(l), {charge: l.charge})),
        });
    }

    /** Tệp Excel đúng các dòng đang lọc kèm dòng tổng: {file_name, buffer}. */
    async export_xlsx(id, filters){
        const detail = await this.lines(id, filters);
        const sheet = exporter.buildSheet(detail, {partyName: detail.statement.party_name});
        return {file_name: exporter.fileName(detail.statement), buffer: exporter.toXlsx(sheet)};
    }

    /** Đối soát chốt bảng kê (draft -> closed), rồi báo nhóm Telegram của bên liên quan (lỗi gửi không làm hỏng việc chốt). */
    async close(id){
        const st = await this._visible(id);
        const closed = await billing.closeStatement(this.db, st, this.user);
        try {
            const notifier = require('../lib/notifier');
            const named = (await this._partyNames([closed]))[0];
            await notifier.notifyStatementClosed(this.db, named);
        } catch (e){
            this.db.app.logger.error({err: e.message, statement: id}, 'kv statement: gửi tin chốt bảng kê lỗi');
        }
        return {id: closed.id, status: closed.status};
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
        const perm = st.relation === billing.RELATIONS.BTCOM ? auth.STATEMENT_BTCOM.id : auth.STATEMENT_PARTNER.id;
        if (!this._can(perm)) throw new KvError(CODES.FORBIDDEN_ROLE, 'Không có quyền xác nhận bảng kê này');
    }

    async write(){
        throw new KvError(CODES.VALIDATION, 'kv.statement chỉ ghi qua lib/billing.js');
    }
}

module.exports = withSchema(KvStatement);
