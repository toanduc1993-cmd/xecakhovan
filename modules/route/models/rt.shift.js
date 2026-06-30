const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const required = true;

/**
 * rt.shift — Ca làm việc chuẩn (E-BE-8B/Q2). department=null → ca mặc định fallback.
 * start_time/end_time dạng 'HH:mm'; workday_minutes để tính "Công".
 */
class RtShift extends Model {
    constructor(db) {
        super('rt_shift', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            department: { datatype: DATATYPES.STRING, label: 'Phòng ban/Chức danh' },
            name: { datatype: DATATYPES.STRING, required, label: 'Tên ca' },
            start_time: { datatype: DATATYPES.SHORT_STRING, required, default: "'08:00'", label: 'Giờ vào' },
            end_time: { datatype: DATATYPES.SHORT_STRING, required, default: "'17:00'", label: 'Giờ ra' },
            workday_minutes: { datatype: DATATYPES.INTEGER, required, default: '480', label: 'Phút/công' },
            is_default: { datatype: DATATYPES.BOOLEAN, required, default: 'false', label: 'Ca mặc định' },
            active: { datatype: DATATYPES.BOOLEAN, required, default: 'true', label: 'Đang dùng' },
        }, db);
    }

    permissions() {
        return { read: auth.VIEW.id, write: auth.MANAGE };
    }
}

module.exports = RtShift;
