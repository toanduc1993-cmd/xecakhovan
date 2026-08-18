/**
 * Vị trí hiển thị của banner App Member (bt_member_banner.position).
 *
 *   carousel    — băng banner vuốt ngang ở giữa trang chủ (hành vi cũ, mặc định)
 *   home_header — ảnh nền đầu trang, dùng cho CẢ Trang chủ lẫn trang Tài khoản; app làm mờ
 *                 (blur) + phủ gradient xanh lên trên để chữ/icon trắng vẫn đọc được.
 *                 App lấy bản ghi home_header đầu tiên theo sort_order, và loại nó khỏi
 *                 băng carousel để không hiện trùng.
 *
 * notNull + default 'carousel': mọi banner đang có giữ nguyên chỗ cũ, không đổi giao diện.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    // ifNotExists: một số môi trường tạo schema bằng model sync() thay vì migration.
    pgm.addColumns('bt_member_banner', {
        position: { type: 'varchar(20)', notNull: true, default: 'carousel' },
    }, { ifNotExists: true });
    // Trang chủ lọc theo (active, position) rồi sắp theo sort_order.
    pgm.createIndex('bt_member_banner', ['active', 'position', 'sort_order'], { ifNotExists: true });
};

exports.down = (pgm) => {
    pgm.dropIndex('bt_member_banner', ['active', 'position', 'sort_order'], { ifExists: true });
    pgm.dropColumns('bt_member_banner', ['position'], { ifExists: true });
};
