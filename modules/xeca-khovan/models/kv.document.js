const {Model, DATATYPES} = require('template-core').models;
const {withSchema} = require('../lib/schema');
const auth = require('../auth');
const {KvError, CODES} = require('../lib/errors');
const required = true;

/**
 * kv.document — chứng từ của yêu cầu (SPEC-ycbs01 §3.2, T3): tờ khai gửi hàng (tokhai), phiếu xuất kho mẫu PX (px),
 * biên bản chênh lệch (bbcl). Trạng thái riêng của chứng từ; chỉ đổi qua lib/documents.js trong transaction của
 * KvRequest.transition() hoặc nhận sự kiện từ Lilog. data = bản chụp nội dung in (không đổi sau khi cấp số).
 */
class KvDocument extends Model {
    constructor(db){
        super('kv_document', {
            id: {pk: true, datatype: 'UUID', label: 'ID'},
            request: {datatype: 'UUID', required, label: 'Yêu cầu', relationship: {model: 'kv.request', ondelete: 'CASCADE'}},
            kind: {datatype: 'VARCHAR(10)', required, label: 'Loại chứng từ'},
            no: {datatype: DATATYPES.SHORT_STRING, required, label: 'Số'},
            revision: {datatype: DATATYPES.SMALLINT, required, default: '0', label: 'Lần cấp (0, 1=A, 2=B…)'},
            status: {datatype: 'VARCHAR(30)', required, label: 'Trạng thái'},
            step: {datatype: DATATYPES.SMALLINT, label: 'Bước'},
            data: {datatype: DATATYPES.JSONB, label: 'Nội dung'},
            issued_at: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Cấp lúc'},
            cancelled_at: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Huỷ lúc'},
            cancel_reason: {datatype: DATATYPES.STRING, label: 'Lý do huỷ'},
        }, db);
        this._unique = ['kind', 'no'];
    }

    permissions(){
        return {read: auth.VIEW.id, list: auth.VIEW.id};
    }

    /** Chứng từ + nhật ký in của một yêu cầu người dùng được xem (đi qua kv.request.get_visible). */
    async list(requestId){
        await this.db.getModel('kv.request', this.context).get_visible(requestId);
        const docs = (await this.pool.query('SELECT * FROM kv_document WHERE request = $1 ORDER BY created_at', [requestId])).rows;
        const prints = docs.length ? (await this.pool.query(
            'SELECT document, print_no, printed_by, channel, reason, printed_at FROM kv_document_print WHERE document = ANY($1) ORDER BY printed_at',
            [docs.map(d => d.id)])).rows : [];
        return docs.map(d => Object.assign(d, {prints: prints.filter(p => p.document === d.id)}));
    }

    async write(){
        throw new KvError(CODES.VALIDATION, 'kv.document chỉ ghi qua nghiệp vụ (lib/documents.js)');
    }
}

module.exports = withSchema(KvDocument);
