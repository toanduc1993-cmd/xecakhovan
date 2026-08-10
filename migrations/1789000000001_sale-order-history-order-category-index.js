/**
 * Index tra cứu lịch sử đơn theo (order_id, category) — phục vụ KPI đếm thành viên.
 *
 * Từ 2026-08-10 các KPI thành viên (CUST_REPEAT / NHOM3_CUST_REPEAT / VNPOST_MEMBER_NEW) xác định
 * kỳ theo THỜI ĐIỂM đơn hoàn tất, đọc từ sale_order_history:
 *   - MIN(created_at) của log category='update-status' chuyển tới trạng thái giao hàng;
 *   - MAX(created_at) của log category='payment.confirm'.
 * Mỗi đơn trong tập xét sinh 2 truy vấn con vào bảng này, nên thiếu index là mỗi lần tính KPI quét
 * toàn bảng lịch sử. Index (order_id, category) phục vụ cả hai truy vấn con.
 *
 * Chỉ thêm index, KHÔNG đổi dữ liệu/cấu trúc cột — an toàn chạy lại.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    pgm.createIndex('sale_order_history', ['order_id', 'category'], {
        name: 'idx_sale_order_history_order_category',
        ifNotExists: true,
    });
};

exports.down = (pgm) => {
    pgm.dropIndex('sale_order_history', null, { name: 'idx_sale_order_history_order_category', ifExists: true });
};
