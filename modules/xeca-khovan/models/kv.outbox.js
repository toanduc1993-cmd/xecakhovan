const {Model, DATATYPES} = require('template-core').models;
const {withSchema} = require('../lib/schema');
const required = true;

/**
 * kv.outbox — transactional outbox gửi sự kiện về Lilog BTCOM (ADR XK-0003). Ghi trong cùng
 * transaction với chuyển trạng thái; worker kv-outbox gửi sau commit.
 */
class KvOutbox extends Model {
    constructor(db){
        super('kv_outbox', {
            id: {pk: true, datatype: 'UUID', label: 'ID'},
            event_id: {datatype: 'UUID', required, unique: true, label: 'Event ID'},
            event_type: {datatype: DATATYPES.SHORT_STRING, required, label: 'Loại sự kiện'},
            request: {datatype: 'UUID', required, label: 'Yêu cầu', relationship: {model: 'kv.request', ondelete: 'CASCADE'}},
            seq: {datatype: DATATYPES.INTEGER, required, label: 'Thứ tự'},
            payload: {datatype: DATATYPES.JSONB, required, label: 'Envelope'},
            status: {datatype: 'VARCHAR(10)', required, default: "'pending'", label: 'Trạng thái'},
            attempts: {datatype: DATATYPES.INTEGER, required, default: '0', label: 'Số lần gửi'},
            last_error: {datatype: DATATYPES.TEXT, label: 'Lỗi gần nhất'},
            sent_at: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Gửi lúc'},
        }, db);
    }

    permissions(){
        const auth = require('../auth');
        return {read: auth.MANAGE.id};
    }
}

module.exports = withSchema(KvOutbox);
