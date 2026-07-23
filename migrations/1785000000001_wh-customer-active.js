/**
 * Trạng thái hoạt động của khách hàng (wh_customer.active).
 *
 * KH ngưng giao dịch KHÔNG được xoá (còn ràng buộc đơn hàng/công nợ lịch sử) → đánh dấu
 * `active = false` thay vì xoá. KH ngưng bị ẩn khỏi mọi dropdown chọn khách hàng và bị chặn
 * khi tạo đơn hàng mới (xem sale.order._assert_customer_active).
 *
 * DEFAULT true: toàn bộ KH hiện có mặc định đang hoạt động — không đổi hành vi dữ liệu cũ.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    // ifNotExists: một số môi trường tạo schema bằng model sync() thay vì migration,
    // cột có thể đã tồn tại → giữ migration chạy được ở mọi nơi.
    pgm.addColumns('wh_customer', {
        active: { type: 'boolean', notNull: true, default: true },
    }, { ifNotExists: true });
    // Dropdown luôn lọc active = true → index partial cho nhánh KH ngưng (thiểu số) là thừa;
    // index thường đủ dùng cho cả 2 chiều lọc ở màn quản trị.
    pgm.createIndex('wh_customer', 'active', { ifNotExists: true });
};

exports.down = (pgm) => {
    pgm.dropIndex('wh_customer', 'active', { ifExists: true });
    pgm.dropColumns('wh_customer', ['active'], { ifExists: true });
};
