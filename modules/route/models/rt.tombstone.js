const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const required = true;

/**
 * rt.tombstone — Nhật ký xoá (hard-delete) để sync_delta trả `deleted` (Contract §1.2).
 * Ghi khi xoá rt_route_line (và có thể mở rộng model khác). `route` để lọc theo tuyến của sale.
 */
class RtTombstone extends Model {
    constructor(db) {
        super('rt_tombstone', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            model: { datatype: DATATYPES.SHORT_STRING, required, label: 'Model' },
            ref_id: { datatype: DATATYPES.INTEGER, required, label: 'ID bản ghi' },
            route: { datatype: DATATYPES.INTEGER, label: 'Tuyến (để lọc theo sale)' },
            // C1 — tombstone KH gỡ khỏi phạm vi 1 sale (model 'wh.customer'): lọc theo sale, không theo tuyến.
            saleman: { datatype: DATATYPES.INTEGER, label: 'Nhân viên (tombstone theo sale)' },
            // C3 — khoá phụ dạng chuỗi (external_code của dòng tồn VNPOST) để sync_delta lọc theo phạm vi sale.
            ref_key: { datatype: DATATYPES.SHORT_STRING, label: 'Khoá phụ (mã điểm VNPOST…)' },
            at: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Thời điểm xoá' },
        }, db);
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
        };
    }
}

module.exports = RtTombstone;
