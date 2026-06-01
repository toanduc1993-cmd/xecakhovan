const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const required = true;

/**
 * rt.visit — Lượt viếng thăm tại điểm bán. status: 0 mở · 1 đang thực hiện · 2 hoàn tất · 9 huỷ.
 * Idempotent theo client_uuid (unique). API open/save_step/close/list bổ sung ở E-BE-4.
 */
class RtVisit extends Model {
    constructor(db) {
        super('rt_visit', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            client_uuid: { datatype: DATATYPES.STRING, unique: true, required, label: 'Client UUID' },
            saleman: { datatype: DATATYPES.INTEGER, required, label: 'Nhân viên', relationship: { model: 'user' } },
            customer: { datatype: DATATYPES.INTEGER, required, label: 'Điểm bán', relationship: { model: 'wh.customer' } },
            route_line: { datatype: DATATYPES.INTEGER, label: 'Dòng tuyến', relationship: { model: 'rt.route.line', ondelete: 'SET NULL' } },
            status: { datatype: DATATYPES.INTEGER, required, default: '0', label: 'Trạng thái' },
            is_offroute: { datatype: DATATYPES.BOOLEAN, required, default: 'false', label: 'Ngoại tuyến' },
            checkin_lat: { datatype: DATATYPES.FLOAT, label: 'Check-in Lat' },
            checkin_lng: { datatype: DATATYPES.FLOAT, label: 'Check-in Lng' },
            checkin_at: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Giờ check-in' },
            checkin_distance_m: { datatype: DATATYPES.FLOAT, label: 'Khoảng cách check-in (m)' },
            checkin_photo: { datatype: DATATYPES.STRING, label: 'Ảnh check-in' },
            checkout_lat: { datatype: DATATYPES.FLOAT, label: 'Check-out Lat' },
            checkout_lng: { datatype: DATATYPES.FLOAT, label: 'Check-out Lng' },
            checkout_at: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Giờ check-out' },
            duration_minutes: { datatype: DATATYPES.INTEGER, label: 'Thời lượng (phút)' },
            meta: { datatype: DATATYPES.JSONB, label: 'Meta' },
        }, db);
    }

    get STATUS() {
        return { OPEN: 0, IN_PROGRESS: 1, DONE: 2, CANCELED: 9 };
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
        };
    }
}

module.exports = RtVisit;
