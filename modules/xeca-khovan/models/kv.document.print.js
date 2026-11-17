const {Model, DATATYPES} = require('template-core').models;
const {withSchema} = require('../lib/schema');
const auth = require('../auth');
const {KvError, CODES} = require('../lib/errors');
const required = true;

/** kv.document.print — nhật ký in chứng từ, chỉ thêm (YCBS-01 §7.3: mọi lần in ghi người, thời điểm, lần thứ). */
class KvDocumentPrint extends Model {
    constructor(db){
        super('kv_document_print', {
            id: {pk: true, datatype: 'UUID', label: 'ID'},
            document: {datatype: 'UUID', required, label: 'Chứng từ', relationship: {model: 'kv.document', ondelete: 'CASCADE'}},
            print_no: {datatype: DATATYPES.SMALLINT, required, label: 'Lần in'},
            printed_by: {datatype: DATATYPES.SHORT_STRING, required, label: 'Người in'},
            channel: {datatype: 'VARCHAR(10)', required, label: 'Kênh (lilog/web)'},
            reason: {datatype: DATATYPES.STRING, label: 'Lý do in lại'},
            file_sha256: {datatype: 'VARCHAR(64)', label: 'Mã kiểm tra tệp'},
            printed_at: {datatype: DATATYPES.TIMESTAMPTZ, required, label: 'In lúc'},
        }, db);
    }

    permissions(){
        return {read: auth.MANAGE.id};
    }

    async write(){
        throw new KvError(CODES.VALIDATION, 'kv.document.print chỉ ghi qua lib/documents.js');
    }
}

module.exports = withSchema(KvDocumentPrint);
