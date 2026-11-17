const {Model, DATATYPES} = require('template-core').models;
const {withSchema} = require('../lib/schema');
const auth = require('../auth');
const {KvError, CODES} = require('../lib/errors');
const required = true;

/** kv.statement.feedback — phản hồi từng dòng bảng kê của bên kia (YCBS-01 §6.4). Chỉ thêm. */
class KvStatementFeedback extends Model {
    constructor(db){
        super('kv_statement_feedback', {
            id: {pk: true, datatype: 'UUID', label: 'ID'},
            statement: {datatype: 'UUID', required, label: 'Bảng kê', relationship: {model: 'kv.statement', ondelete: 'CASCADE'}},
            charge: {datatype: 'UUID', label: 'Lượt phí', relationship: {model: 'kv.charge', ondelete: 'SET NULL'}},
            status: {datatype: 'VARCHAR(10)', required, label: 'Đồng ý / khiếu nại'},
            note: {datatype: DATATYPES.STRING, label: 'Ghi chú'},
            by_user: {datatype: DATATYPES.SHORT_STRING, required, label: 'Người phản hồi'},
        }, db);
    }

    permissions(){
        return {read: auth.BILLING.id};
    }

    async write(){
        throw new KvError(CODES.VALIDATION, 'Dùng kv.statement.feedback');
    }
}

module.exports = withSchema(KvStatementFeedback);
