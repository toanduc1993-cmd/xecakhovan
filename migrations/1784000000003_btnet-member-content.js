/**
 * Nội dung cho App Member: bài viết khuyến mại + banner.
 *
 * Module `website` (article/category) KHÔNG được nạp trong config nên không tái dùng được;
 * hai bảng này thuộc module btnet, phạm vi hẹp đúng nhu cầu app.
 *
 * Cả hai dùng cửa sổ xuất bản publish_from/publish_to (NULL = không giới hạn) + active,
 * để bật/tắt theo lịch mà không phải xoá dữ liệu.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    const now = pgm.func('now()');

    pgm.createTable('bt_member_post', {
        id: 'id',
        title: { type: 'varchar(250)', notNull: true },
        summary: { type: 'varchar(500)' },              // tóm tắt hiện ở danh sách
        body: { type: 'text' },                          // nội dung (soạn thảo, có thể là HTML)
        image_url: { type: 'varchar(1000)' },
        image_key: { type: 'varchar(500)' },             // key MinIO để xoá/thay
        active: { type: 'boolean', notNull: true, default: true },
        publish_from: { type: 'timestamptz' },
        publish_to: { type: 'timestamptz' },
        sort_order: { type: 'integer', notNull: true, default: 0 },
        created_at: { type: 'timestamptz', notNull: true, default: now },
        updated_at: { type: 'timestamptz', notNull: true, default: now },
    }, { ifNotExists: true });
    pgm.createIndex('bt_member_post', ['active', 'publish_from'], { ifNotExists: true });

    pgm.createTable('bt_member_banner', {
        id: 'id',
        title: { type: 'varchar(250)', notNull: true },
        image_url: { type: 'varchar(1000)', notNull: true },
        image_key: { type: 'varchar(500)' },
        // Điều hướng khi chạm banner: none | post | product | url
        link_type: { type: 'varchar(20)', notNull: true, default: 'none' },
        link_value: { type: 'varchar(500)' },            // post_id / product_id / URL
        active: { type: 'boolean', notNull: true, default: true },
        publish_from: { type: 'timestamptz' },
        publish_to: { type: 'timestamptz' },
        sort_order: { type: 'integer', notNull: true, default: 0 },
        created_at: { type: 'timestamptz', notNull: true, default: now },
        updated_at: { type: 'timestamptz', notNull: true, default: now },
    }, { ifNotExists: true });
    pgm.createIndex('bt_member_banner', ['active', 'sort_order'], { ifNotExists: true });
};

exports.down = (pgm) => {
    pgm.dropTable('bt_member_banner');
    pgm.dropTable('bt_member_post');
};
