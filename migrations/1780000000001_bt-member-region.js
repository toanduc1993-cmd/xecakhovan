/**
 * ADR-0002 — Canonical entity "Khu vực" (bt_region) cho App BTNET Member + bảng ánh xạ.
 *  - bt_region: khu vực/tỉnh; storer_id = owner đơn hàng, warehouse_id = tồn theo tỉnh.
 *  - bt_region_product: danh mục theo khu vực (SKU bán ở tỉnh nào) + trạng thái.
 *  - bt_member_region: thành viên × khu vực (nhiều-nhiều).
 *  - bt_region_group_price: (khu vực × nhóm) → sale_price; hiệu lực theo thời gian.
 * Integer PK theo ngoại lệ ADR-0002 (nhất quán FK với account/wh_customer/product/sale_*).
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    const now = pgm.func('now()');

    pgm.createTable('bt_region', {
        id: 'id',
        code: { type: 'varchar(50)', notNull: true, unique: true },
        name: { type: 'varchar(200)', notNull: true },
        storer_id: { type: 'integer', references: 'wh_storer' },     // owner đơn hàng của khu vực
        warehouse_id: { type: 'integer', references: 'wh_warehouse' }, // tồn kho phục vụ khu vực
        status: { type: 'varchar(20)', notNull: true, default: 'active' },
        external_id: { type: 'varchar(100)' },
        created_at: { type: 'timestamptz', notNull: true, default: now },
        updated_at: { type: 'timestamptz', notNull: true, default: now },
    });
    pgm.createIndex('bt_region', 'created_at');

    pgm.createTable('bt_region_product', {
        id: 'id',
        region_id: { type: 'integer', notNull: true, references: 'bt_region', onDelete: 'CASCADE' },
        product_id: { type: 'integer', notNull: true, references: 'product' },
        status: { type: 'varchar(20)', notNull: true, default: 'active' },
        external_id: { type: 'varchar(100)' },
        created_at: { type: 'timestamptz', notNull: true, default: now },
        updated_at: { type: 'timestamptz', notNull: true, default: now },
    });
    pgm.createIndex('bt_region_product', 'region_id');
    pgm.createIndex('bt_region_product', 'created_at');
    pgm.addConstraint('bt_region_product', 'bt_region_product_uniq', { unique: ['region_id', 'product_id'] });

    pgm.createTable('bt_member_region', {
        id: 'id',
        customer_id: { type: 'integer', notNull: true, references: 'wh_customer', onDelete: 'CASCADE' },
        region_id: { type: 'integer', notNull: true, references: 'bt_region', onDelete: 'CASCADE' },
        created_at: { type: 'timestamptz', notNull: true, default: now },
        updated_at: { type: 'timestamptz', notNull: true, default: now },
    });
    pgm.createIndex('bt_member_region', 'customer_id');
    pgm.createIndex('bt_member_region', 'region_id');
    pgm.addConstraint('bt_member_region', 'bt_member_region_uniq', { unique: ['customer_id', 'region_id'] });

    pgm.createTable('bt_region_group_price', {
        id: 'id',
        region_id: { type: 'integer', notNull: true, references: 'bt_region', onDelete: 'CASCADE' },
        group_id: { type: 'integer', notNull: true, references: 'sale_customer_group' }, // nhóm thành viên
        sale_price_id: { type: 'integer', notNull: true, references: 'sale_price' },       // bảng giá ánh xạ
        from_date: { type: 'timestamptz', notNull: true, default: now },
        to_date: { type: 'timestamptz' }, // null = vô thời hạn
        created_at: { type: 'timestamptz', notNull: true, default: now },
        updated_at: { type: 'timestamptz', notNull: true, default: now },
    });
    pgm.createIndex('bt_region_group_price', ['region_id', 'group_id']);
    pgm.createIndex('bt_region_group_price', 'created_at');
    pgm.addConstraint('bt_region_group_price', 'bt_region_group_price_uniq', { unique: ['region_id', 'group_id', 'from_date'] });
};

exports.down = (pgm) => {
    pgm.dropTable('bt_region_group_price');
    pgm.dropTable('bt_member_region');
    pgm.dropTable('bt_region_product');
    pgm.dropTable('bt_region');
};
