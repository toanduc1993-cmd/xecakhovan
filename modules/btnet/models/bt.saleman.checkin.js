const core = require('template-core');
const { DATATYPES, Model } = core.models;
const moment = require('moment');
const auth = require('../auth');
const { notesByClientUuid } = require('../../route/lib/visit_notes');
const required = true;

/**
 * bt.saleman.checkin — Check-in GPS khi thăm KH (Pilot R-BE-1).
 * Nguồn cho K5 (checkin_type=vnpost_xa), ASM report, migration. Idempotent qua client_uuid.
 */
class BtSalemanCheckin extends Model {
    constructor(db) {
        super('bt_saleman_checkin', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            saleman_id: { datatype: DATATYPES.INTEGER, required, label: 'CVKD', relationship: { model: 'user' } },
            customer_id: { datatype: DATATYPES.INTEGER, required, label: 'Khách hàng', relationship: { model: 'wh.customer' } },
            lat: { datatype: 'NUMERIC(10,7)', required, label: 'Lat' },
            lng: { datatype: 'NUMERIC(10,7)', required, label: 'Lng' },
            accuracy_m: { datatype: 'NUMERIC(8,2)', label: 'Độ chính xác (m)' },
            distance_m: { datatype: DATATYPES.FLOAT, label: 'Khoảng cách tới KH (m)' },
            checkin_type: { datatype: DATATYPES.SHORT_STRING, required, default: "'customer'", label: 'Loại check-in' },
            note: { datatype: DATATYPES.TEXT, label: 'Ghi chú' },
            photo_id: { datatype: DATATYPES.STRING, label: 'Ảnh check-in (file_id)' },
            photo_taken_at: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Thời điểm chụp ảnh' },
            client_uuid: { datatype: DATATYPES.STRING, unique: true, label: 'Client UUID' },
            checkin_at: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Giờ check-in' },
            synced_at: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Giờ đồng bộ' },
        }, db);
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
            detail: auth.VIEW,
        };
    }

    /**
     * Chi tiết check-in điểm bán cho màn Web Admin (theo dõi ASM).
     * arg { from, to, saleman?, customer?, checkin_type? }. Mặc định tháng hiện tại.
     * Trả từng lượt + tên CVKD + tên/mã KH.
     */
    async detail(arg) {
        arg = arg || {};
        const start = arg.from ? moment(arg.from).startOf('day').toDate() : moment().startOf('month').toDate();
        const end = arg.to ? moment(arg.to).endOf('day').toDate() : moment().endOf('day').toDate();
        const domains = [['checkin_at', '>=', start], ['checkin_at', '<=', end]];
        if (arg.saleman) domains.push(['saleman_id', '=', arg.saleman]);
        if (arg.customer) domains.push(['customer_id', '=', arg.customer]);
        if (arg.checkin_type) domains.push(['checkin_type', '=', arg.checkin_type]);
        const rows = await this.search(domains, {
            includes: ['saleman_id', 'customer_id'],
            fields: ['*', 'saleman_id.name', 'customer_id.name', 'customer_id.code'],
            orderBy: 'checkin_at DESC',
            limit: 2000,
        });
        // Cột Ghi chú: bt_saleman_checkin.note LUÔN rỗng (App không có ô nhập lúc check-in).
        // Ghi chú thật ở rt_visit_step (bước 5, ghi SAU check-in) → phải đọc TẠI THỜI ĐIỂM
        // truy vấn qua cầu client_uuid (rt.visit._bridge_checkin), không copy lúc check-in.
        // Không map được → giữ giá trị cũ/để trống, không lỗi (helper soft-fail).
        const notes = await notesByClientUuid(this.db, rows.map((r) => r.client_uuid));
        for (const r of rows) {
            const n = r.client_uuid != null ? notes[r.client_uuid] : undefined;
            r.note = n !== undefined ? n : (r.note || '');
        }
        return rows;
    }
}

module.exports = BtSalemanCheckin;
