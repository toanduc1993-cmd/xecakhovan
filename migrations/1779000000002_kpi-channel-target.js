/**
 * Module kpi · Chỉ tiêu các kênh (chủ hàng) — clone cấu trúc bt_target / bt_target_detail
 * của module btnet sang namespace kpi, gắn thêm kênh (owner → wh_storer).
 *
 *   kpi_channel_target        — header chỉ tiêu: 1 kênh (owner) + khoảng thời gian + giá trị tổng.
 *   kpi_channel_target_detail — phân bổ tỉ trọng % theo 3 chiều (CASCADE theo target):
 *                               customer_group → sale_customer_group,
 *                               product_category → product_category (TÁCH khỏi bt_category của btnet),
 *                               product → product.
 *
 * Phần báo cáo/tiến độ làm sau (chỉ quản lý cấu hình chỉ tiêu ở bước này).
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    const now = pgm.func('now()');

    pgm.createTable('kpi_channel_target', {
        id: 'id',
        owner: { type: 'integer', notNull: true, references: 'wh_storer' },
        name: { type: 'varchar(1250)', notNull: true },
        from_date: { type: 'timestamptz', notNull: true },
        to_date: { type: 'timestamptz', notNull: true },
        amount: { type: 'numeric(19,2)', notNull: true, default: 0 },
        meta: { type: 'jsonb' },
        created_at: { type: 'timestamptz', notNull: true, default: now },
        updated_at: { type: 'timestamptz', notNull: true, default: now },
    });
    pgm.createIndex('kpi_channel_target', ['owner', 'from_date'], { name: 'idx_kpi_channel_target_owner_from' });

    pgm.createTable('kpi_channel_target_detail', {
        id: 'id',
        target: { type: 'integer', notNull: true, references: 'kpi_channel_target', onDelete: 'CASCADE' },
        detail_group: { type: 'varchar(30)', notNull: true },
        customer_group: { type: 'integer', references: 'sale_customer_group' },
        product_category: { type: 'integer', references: 'product_category', onDelete: 'SET NULL' },
        product: { type: 'integer', references: 'product' },
        amount: { type: 'numeric(19,2)', notNull: true, default: 0 },
        percentage: { type: 'numeric(5,2)', notNull: true, default: 0 },
        created_at: { type: 'timestamptz', notNull: true, default: now },
        updated_at: { type: 'timestamptz', notNull: true, default: now },
    });
    pgm.createIndex('kpi_channel_target_detail', 'target');
    pgm.createIndex('kpi_channel_target_detail', ['target', 'detail_group'], { name: 'idx_kpi_ctd_target_group' });
};

exports.down = (pgm) => {
    pgm.dropTable('kpi_channel_target_detail');
    pgm.dropTable('kpi_channel_target');
};
