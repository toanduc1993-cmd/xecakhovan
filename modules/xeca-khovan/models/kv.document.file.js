const {Model, DATATYPES} = require('template-core').models;
const {withSchema} = require('../lib/schema');
const auth = require('../auth');
const {KvError, CODES} = require('../lib/errors');
const required = true;

/**
 * kv.document.file — bản đã ký đưa lên hệ thống (ảnh từ app, tệp quét từ web) gắn với chứng từ (YCBS-01 §7.3).
 * Không xoá: thay bằng bản mới (replaced_by), giữ nhật ký. File nằm ở app.storage (ADR XK-0007).
 */
class KvDocumentFile extends Model {
    constructor(db){
        super('kv_document_file', {
            id: {pk: true, datatype: 'UUID', label: 'ID'},
            document: {datatype: 'UUID', required, label: 'Chứng từ', relationship: {model: 'kv.document', ondelete: 'CASCADE'}},
            step: {datatype: DATATYPES.SMALLINT, label: 'Bước'},
            file_url: {datatype: DATATYPES.STRING_LONG, required, label: 'Tệp'},
            uploaded_by: {datatype: DATATYPES.SHORT_STRING, required, label: 'Người tải lên'},
            replaced_by: {datatype: 'UUID', label: 'Bị thay bởi'},
        }, db);
    }

    permissions(){
        return {read: auth.VIEW.id};
    }

    async write(){
        throw new KvError(CODES.VALIDATION, 'kv.document.file chỉ ghi qua lib/documents.js');
    }
}

module.exports = withSchema(KvDocumentFile);
