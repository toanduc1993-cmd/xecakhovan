/**
 * ADR-0003 — Ảnh sản phẩm (gallery) lưu trên MinIO.
 * product_image: nhiều ảnh / SKU. product.image (cột cũ) giữ làm ảnh mặc định denormalized.
 * object_key = key trên MinIO (để xoá/thay); url = public URL (CDN/MinIO) app tải + cache.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    const now = pgm.func('now()');
    pgm.createTable('product_image', {
        id: 'id',
        product_id: { type: 'integer', notNull: true, references: 'product', onDelete: 'CASCADE' },
        url: { type: 'varchar(1000)', notNull: true },
        object_key: { type: 'varchar(500)' },            // key trên MinIO (null nếu ảnh ngoài)
        is_default: { type: 'boolean', notNull: true, default: false },
        sort_order: { type: 'integer', notNull: true, default: 0 },
        source_type: { type: 'varchar(30)', notNull: true, default: 'upload' }, // upload | external | etl
        created_at: { type: 'timestamptz', notNull: true, default: now },
        updated_at: { type: 'timestamptz', notNull: true, default: now },
    });
    pgm.createIndex('product_image', 'product_id');
    pgm.createIndex('product_image', 'created_at');
    // Mỗi SKU tối đa 1 ảnh mặc định (partial unique).
    pgm.createIndex('product_image', 'product_id', {
        name: 'product_image_one_default',
        unique: true,
        where: 'is_default = true',
    });
};

exports.down = (pgm) => {
    pgm.dropTable('product_image');
};
