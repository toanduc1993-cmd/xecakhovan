const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const required = true;

/**
 * bt.member.device — FCM device token của thành viên (BRD §4.8). Nguồn để worker gửi push qua
 * firebase-admin (SAU commit, qua BullMQ). Idempotent theo token (unique).
 */
class BtMemberDevice extends Model {
    constructor(db) {
        super('bt_member_device', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            customer_id: { datatype: DATATYPES.INTEGER, required, label: 'Thành viên', relationship: { model: 'wh.customer' } },
            token: { datatype: DATATYPES.SHORT_STRING, required, label: 'FCM token' },
            platform: { datatype: DATATYPES.SHORT_STRING, label: 'Nền tảng' },
            enabled: { datatype: DATATYPES.BOOLEAN, label: 'Bật' },
        }, db);
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
        };
    }
}

module.exports = BtMemberDevice;
