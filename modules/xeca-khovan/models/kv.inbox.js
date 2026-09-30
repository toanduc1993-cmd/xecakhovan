const {Model, DATATYPES} = require('template-core').models;
const {withSchema} = require('../lib/schema');
const required = true;

/** kv.inbox — event_id đã nhận từ Lilog BTCOM, chống xử lý trùng (ADR XK-0003). */
class KvInbox extends Model {
    constructor(db){
        super('kv_inbox', {
            event_id: {pk: true, datatype: 'UUID', label: 'Event ID'},
            event_type: {datatype: DATATYPES.SHORT_STRING, required, label: 'Loại sự kiện'},
            source: {datatype: DATATYPES.SHORT_STRING, required, label: 'Nguồn'},
            request: {datatype: 'UUID', label: 'Yêu cầu'},
            result: {datatype: DATATYPES.JSONB, label: 'Kết quả'},
        }, db);
    }

    permissions(){
        return {};
    }
}

module.exports = withSchema(KvInbox);
