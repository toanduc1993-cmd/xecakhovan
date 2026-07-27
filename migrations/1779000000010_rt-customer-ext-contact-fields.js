/**
 * DMS · Trường liên hệ mở rộng cho điểm bán (yêu cầu 34A):
 * SĐT Zalo / Tên TK Zalo / Link Facebook — lưu ở rt_customer_ext (hồ sơ đi tuyến per-KH),
 * KHÔNG thêm cột vào wh_customer (bảng dùng chung toàn ERP).
 * Thay đổi AN TOÀN: chỉ ADD cột nullable. down: bỏ cột.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    pgm.addColumns('rt_customer_ext', {
        zalo_phone: { type: 'varchar(50)' },
        zalo_account: { type: 'varchar(50)' },
        facebook_url: { type: 'varchar(255)' },
    });
};

exports.down = (pgm) => {
    pgm.dropColumns('rt_customer_ext', ['zalo_phone', 'zalo_account', 'facebook_url']);
};
