/**
 * Phân loại bài viết App Member.
 *
 * bt_member_post vốn chỉ dùng cho khuyến mại; thêm `category` để tái dùng cho tin tức /
 * hướng dẫn / chính sách mà không phải tách bảng. Mặc định 'promotion' nên bài đã có
 * tự thuộc nhóm khuyến mại — app lọc category='promotion' vẫn thấy đủ như trước.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    pgm.addColumns('bt_member_post', {
        category: { type: 'varchar(30)', notNull: true, default: 'promotion' },
    }, { ifNotExists: true });
    // Lọc theo (loại + đang đăng) là truy vấn chính của app.
    pgm.createIndex('bt_member_post', ['category', 'active'], { ifNotExists: true });
};

exports.down = (pgm) => {
    pgm.dropColumns('bt_member_post', ['category']);
};
