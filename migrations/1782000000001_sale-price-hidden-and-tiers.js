/**
 * Bảng giá: ẩn/hiện SP (cho app thành viên bt.member) + giá bậc thang (kể cả combo).
 *
 * - sale_price_item.hidden: ẩn SP khỏi app thành viên. Mặc định false (hiện).
 *   Chỉ ảnh hưởng đường đọc dành cho thành viên (SalePrice.products({member_visible:true}));
 *   mọi luồng staff (đặt đơn back office, app CVKD, loyalty) vẫn thấy tất cả.
 * - sale_price_tier: bậc giá theo số lượng (min_qty theo ĐVCB). price = giá 1 ĐVCB cho
 *   SP thường; với combo để tính từ breakdown thành phần (Σ sale_price_tier_item).
 * - sale_price_tier_item: breakdown giá thành phần combo theo từng bậc, mirror
 *   product_combo.price để reconciliation khi tách combo xuất kho vẫn khớp.
 *
 * Bậc cơ sở (min_qty = 1) = sale_price_item.price sẵn có ⇒ không backfill/seed.
 * PK SERIAL + FK integer + numeric tiền: theo convention repo (product_combo, sale_price_item).
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    pgm.addColumn('sale_price_item', {
        hidden: { type: 'boolean', notNull: true, default: false },
    }, { ifNotExists: true });

    pgm.createTable('sale_price_tier', {
        id: 'id',
        sale_price_item: { type: 'integer', notNull: true, references: 'sale_price_item', onDelete: 'CASCADE' },
        min_qty: { type: 'numeric(13,3)', notNull: true },
        price: { type: 'numeric(12,2)' },
    }, { ifNotExists: true, constraints: { unique: ['sale_price_item', 'min_qty'] } });
    pgm.createIndex('sale_price_tier', 'sale_price_item', { ifNotExists: true });

    pgm.createTable('sale_price_tier_item', {
        id: 'id',
        sale_price_tier: { type: 'integer', notNull: true, references: 'sale_price_tier', onDelete: 'CASCADE' },
        item: { type: 'integer', notNull: true, references: 'product', onDelete: 'CASCADE' },
        price: { type: 'numeric(12,2)', notNull: true },
    }, { ifNotExists: true, constraints: { unique: ['sale_price_tier', 'item'] } });
    pgm.createIndex('sale_price_tier_item', 'sale_price_tier', { ifNotExists: true });
};

exports.down = (pgm) => {
    pgm.dropTable('sale_price_tier_item', { ifExists: true });
    pgm.dropTable('sale_price_tier', { ifExists: true });
    pgm.dropColumn('sale_price_item', 'hidden', { ifExists: true });
};
