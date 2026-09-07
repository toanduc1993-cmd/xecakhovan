const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const required = true;

/**
 * rt.vnpost.stock.sync.log — C3: mỗi lần chạy đồng bộ tồn VNPOST 1 dòng (tra được lịch sử).
 * status: 'running' | 'success' | 'deferred' (hoãn — dữ liệu đêm btcom26 chưa về) | 'error'.
 */
class RtVnpostStockSyncLog extends Model {
    constructor(db) {
        super('rt_vnpost_stock_sync_log', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            mode: { datatype: DATATYPES.SHORT_STRING, required, label: 'Chế độ' }, // incremental | full
            status: { datatype: DATATYPES.SHORT_STRING, required, label: 'Kết quả' },
            started_at: { datatype: DATATYPES.TIMESTAMPTZ, required, label: 'Bắt đầu' },
            finished_at: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Kết thúc' },
            duration_ms: { datatype: DATATYPES.INTEGER, label: 'Thời lượng (ms)' },
            outlets: { datatype: DATATYPES.INTEGER, label: 'Số điểm trong phạm vi' },
            outlets_returned: { datatype: DATATYPES.INTEGER, label: 'Số điểm có dữ liệu' },
            rows: { datatype: DATATYPES.INTEGER, label: 'Số dòng ghi' },
            pages: { datatype: DATATYPES.INTEGER, label: 'Số trang' },
            deleted: { datatype: DATATYPES.INTEGER, label: 'Số dòng xoá (full)' },
            as_of: { datatype: DATATYPES.TIMESTAMPTZ, label: 'as_of response đầu' },
            updated_since: { datatype: DATATYPES.STRING, label: 'updated_since đã gửi' },
            data_as_of: { datatype: DATATYPES.TIMESTAMPTZ, label: 'data_as_of (/health)' },
            message: { datatype: DATATYPES.STRING_LONG, label: 'Thông điệp' },
            errors: { datatype: DATATYPES.JSONB, label: 'Lỗi' },
            triggered_by: { datatype: DATATYPES.SHORT_STRING, label: 'Kích hoạt bởi' }, // schedule | manual:<user>
        }, db);
        this.name = 'rt.vnpost.stock.sync.log';
    }

    permissions() {
        return { read: auth.VIEW.id, write: auth.MANAGE };
    }

    /** Core _write không serialize JSONB → stringify errors trước khi ghi (như rt.route.line.weekdays). */
    async write(args, options) {
        const a = Object.assign({}, args);
        if (a.errors !== undefined && typeof a.errors !== 'string') a.errors = JSON.stringify(a.errors == null ? [] : a.errors);
        return super.write(a, options);
    }
}

module.exports = RtVnpostStockSyncLog;
