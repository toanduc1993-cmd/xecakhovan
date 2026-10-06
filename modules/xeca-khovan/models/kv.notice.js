const {Model, DATATYPES} = require('template-core').models;
const {withSchema} = require('../lib/schema');
const auth = require('../auth');
const {KvError, CODES} = require('../lib/errors');
const required = true;

/**
 * kv.notice — mỗi lần báo một tài xế có việc cần làm (SPEC §6.2): theo dõi đã xem, nhắc lại 5 phút,
 * báo người dự phòng 15 phút. Ghi bởi lib/notifier.js (adapter fcm) và lib/reminders.js; "đã xem" ghi khi tài xế
 * mở chi tiết (kv.request.detail). push_* = kết quả lần gửi đầu (SPEC §6.1), để thấy lỗi FCM trên web.
 */
class KvNotice extends Model {
    constructor(db){
        super('kv_notice', {
            id: {pk: true, datatype: 'UUID', label: 'ID'},
            request: {datatype: 'UUID', required, label: 'Yêu cầu', relationship: {model: 'kv.request', ondelete: 'CASCADE'}},
            party_id: {datatype: DATATYPES.INTEGER, required, label: 'Tài xế', relationship: {model: 'res.party'}},
            role: {datatype: 'VARCHAR(10)', required, label: 'Vai trò'},
            action: {datatype: 'VARCHAR(30)', label: 'Việc cần làm'},
            body: {datatype: DATATYPES.STRING, label: 'Nội dung'},
            status_at_send: {datatype: 'VARCHAR(30)', required, label: 'Trạng thái lúc gửi'},
            version_at_send: {datatype: DATATYPES.INTEGER, required, label: 'Version lúc gửi'},
            sent_at: {datatype: DATATYPES.TIMESTAMPTZ, required, label: 'Gửi lúc'},
            seen_at: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Xem lúc'},
            reminded_at: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Nhắc lại lúc'},
            escalated_at: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Báo dự phòng lúc'},
            push_status: {datatype: 'VARCHAR(20)', label: 'Kết quả push'},
            push_sent: {datatype: DATATYPES.INTEGER, label: 'Số máy nhận'},
            push_error: {datatype: 'VARCHAR(255)', label: 'Lỗi push'},
            pushed_at: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Push lúc'},
        }, db);
    }

    permissions(){
        return {read: auth.VIEW.id};
    }

    async write(){
        throw new KvError(CODES.VALIDATION, 'kv.notice chỉ ghi bởi hệ thống thông báo');
    }
}

module.exports = withSchema(KvNotice);
