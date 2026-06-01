const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const required = true;

/**
 * rt.track — Điểm GPS theo thời gian (giám sát + lịch sử). Khối lượng lớn → id bigserial.
 * Index (saleman, at) tạo trong migration. Ingest batch ở E-BE-6.
 */
class RtTrack extends Model {
    constructor(db) {
        super('rt_track', {
            id: { pk: true, datatype: DATATYPES.BIG_SERIAL, label: 'ID' },
            saleman: { datatype: DATATYPES.INTEGER, required, label: 'Nhân viên', relationship: { model: 'user' } },
            lat: { datatype: DATATYPES.FLOAT, required, label: 'Lat' },
            lng: { datatype: DATATYPES.FLOAT, required, label: 'Lng' },
            at: { datatype: DATATYPES.TIMESTAMPTZ, required, label: 'Thời điểm' },
            acc: { datatype: DATATYPES.FLOAT, label: 'Độ chính xác (m)' },
            speed: { datatype: DATATYPES.FLOAT, label: 'Tốc độ' },
        }, db);
    }

    permissions() {
        return {
            read: auth.MONITOR.id,
            write: auth.MOBILE,
        };
    }
}

module.exports = RtTrack;
