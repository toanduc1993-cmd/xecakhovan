const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const required = true;

/**
 * rt.attendance — Chấm công ca (shift) + báo nghỉ (leave). status dùng cho duyệt nghỉ.
 * Idempotent theo client_uuid (unique). API check_in/check_out/leave bổ sung ở E-BE-4.
 */
class RtAttendance extends Model {
    constructor(db) {
        super('rt_attendance', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            client_uuid: { datatype: DATATYPES.STRING, unique: true, required, label: 'Client UUID' },
            saleman: { datatype: DATATYPES.INTEGER, required, label: 'Nhân viên', relationship: { model: 'user' } },
            type: { datatype: DATATYPES.SHORT_STRING, required, default: "'shift'", label: 'Loại' },
            check_in_at: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Giờ vào' },
            check_in_lat: { datatype: DATATYPES.FLOAT, label: 'Lat vào' },
            check_in_lng: { datatype: DATATYPES.FLOAT, label: 'Lng vào' },
            check_in_photo: { datatype: DATATYPES.STRING, label: 'Selfie vào' },
            check_out_at: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Giờ ra' },
            check_out_lat: { datatype: DATATYPES.FLOAT, label: 'Lat ra' },
            check_out_lng: { datatype: DATATYPES.FLOAT, label: 'Lng ra' },
            worked_minutes: { datatype: DATATYPES.INTEGER, label: 'Phút làm việc' },
            leave_type: { datatype: DATATYPES.SHORT_STRING, label: 'Loại nghỉ' },
            leave_from: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Nghỉ từ' },
            leave_to: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Nghỉ đến' },
            reason: { datatype: DATATYPES.STRING_LONG, label: 'Lý do' },
            status: { datatype: DATATYPES.INTEGER, required, default: '0', label: 'Trạng thái duyệt' },
        }, db);
    }

    get TYPE() {
        return { SHIFT: 'shift', LEAVE: 'leave' };
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
        };
    }
}

module.exports = RtAttendance;
