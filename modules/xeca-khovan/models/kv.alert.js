const {Model, DATATYPES} = require('template-core').models;
const {withSchema} = require('../lib/schema');
const auth = require('../auth');
const required = true;

/** kv.alert — dấu đã gửi cảnh báo: mỗi (yêu cầu, quy tắc, mốc) chỉ gửi một lần (YCBS-01 §9.3). */
class KvAlert extends Model {
    constructor(db){
        super('kv_alert', {
            id: {pk: true, datatype: 'UUID', label: 'ID'},
            request: {datatype: 'UUID', required, label: 'Yêu cầu', relationship: {model: 'kv.request', ondelete: 'CASCADE'}},
            rule: {datatype: DATATYPES.SHORT_STRING, required, label: 'Quy tắc'},
            milestone: {datatype: DATATYPES.SHORT_STRING, required, label: 'Mốc'},
            sent_at: {datatype: DATATYPES.TIMESTAMPTZ, required, label: 'Gửi lúc'},
        }, db);
    }

    permissions(){
        return {read: auth.MANAGE.id};
    }
}

module.exports = withSchema(KvAlert);
