/**
 * 64A.3 — Kết cục viếng thăm: 'normal' | 'store_closed' (điểm bán đóng cửa).
 * Đóng cửa: sale đến nơi + ảnh check-in nhưng cửa hàng đóng → close() bỏ qua bước
 * bắt buộc, visit vẫn DONE và VẪN TÍNH độ phủ (distinct customer có visit).
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    pgm.addColumn('rt_visit', {
        outcome: { type: 'varchar(20)', notNull: true, default: 'normal' },
    });
};

exports.down = (pgm) => {
    pgm.dropColumn('rt_visit', 'outcome');
};
