/**
 * DMS · Quản lý tuyến — bổ sung trường CẤP TUYẾN cho rt_route (guide 22_ROUTE_FIELDS_GUIDE).
 * Giữ tần suất F1/F2/F4/F8 + thứ ở cấp ĐIỂM BÁN (rt_route_line) — KHÔNG đổi.
 * Thêm: Vùng/Nhóm, "Không giới hạn", Ngày đi tuyến (thứ mặc định 2..8), Ngày bắt đầu.
 * Người tạo/cập nhật hiển thị từ sys_log (như #9) — không cần cột mới. Khớp models/rt.route.js.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    pgm.addColumns('rt_route', {
        region: { type: 'varchar(50)' },
        unlimited: { type: 'boolean', notNull: true, default: false },
        visit_weekdays: { type: 'jsonb' }, // int[] 2..8 (T2..CN); [0]/rỗng = không giới hạn
        start_date: { type: 'date' },
    });
};

exports.down = (pgm) => {
    pgm.dropColumns('rt_route', ['region', 'unlimited', 'visit_weekdays', 'start_date']);
};
