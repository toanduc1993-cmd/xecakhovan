const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const required = true;

/**
 * rt.alert — Cảnh báo giám sát (sinh tự động ở E-BE-6).
 * type ∈ no_checkin · wrong_route · idle · out_of_zone (Contract §0).
 */
class RtAlert extends Model {
    constructor(db) {
        super('rt_alert', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            saleman: { datatype: DATATYPES.INTEGER, label: 'Nhân viên', relationship: { model: 'user' } },
            type: { datatype: DATATYPES.SHORT_STRING, required, label: 'Loại cảnh báo' },
            info: { datatype: DATATYPES.JSONB, label: 'Chi tiết' },
            at: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Thời điểm' },
            resolved: { datatype: DATATYPES.BOOLEAN, required, default: 'false', label: 'Đã xử lý' },
        }, db);
    }

    permissions() {
        return {
            read: auth.MONITOR.id,
            write: auth.MONITOR,
        };
    }
}

module.exports = RtAlert;
