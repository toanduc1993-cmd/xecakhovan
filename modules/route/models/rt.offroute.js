const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const required = true;

/**
 * rt.offroute — Yêu cầu đi ngoại tuyến + trạng thái duyệt. status: 0 chờ · 1 duyệt · 2 từ chối.
 * order_allowed theo offroute_order_policy. Workflow duyệt ở E-BE-8.
 */
class RtOffroute extends Model {
    constructor(db) {
        super('rt_offroute', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            client_uuid: { datatype: DATATYPES.STRING, unique: true, required, label: 'Client UUID' },
            saleman: { datatype: DATATYPES.INTEGER, required, label: 'Nhân viên', relationship: { model: 'user' } },
            customer: { datatype: DATATYPES.INTEGER, label: 'Điểm bán', relationship: { model: 'wh.customer' } },
            lat: { datatype: DATATYPES.FLOAT, label: 'Lat' },
            lng: { datatype: DATATYPES.FLOAT, label: 'Lng' },
            reason: { datatype: DATATYPES.STRING_LONG, label: 'Lý do' },
            status: { datatype: DATATYPES.INTEGER, required, default: '0', label: 'Trạng thái duyệt' },
            order_allowed: { datatype: DATATYPES.BOOLEAN, required, default: 'false', label: 'Cho phép đặt đơn' },
            approver: { datatype: DATATYPES.INTEGER, label: 'Người duyệt', relationship: { model: 'user' } },
            approved_at: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Thời điểm duyệt' },
        }, db);
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
        };
    }
}

module.exports = RtOffroute;
