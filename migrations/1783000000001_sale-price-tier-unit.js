/**
 * Bậc thang giá SP phi combo: cho phép chọn ĐƠN VỊ TÍNH cho mỗi bậc.
 * - sale_price_tier.unit: đơn vị người dùng nhập bậc (NULL = ĐVCB, tương thích cũ).
 * QUY ƯỚC LƯU: min_qty LƯU THEO ĐVCB (để so sánh nhanh khi resolve), price LƯU THEO
 * ĐƠN VỊ ĐÃ CHỌN (giữ nguyên số nhập, tránh mất chính xác khi chia). resolve/products
 * quy price về ĐVCB = price / (ĐVCB mỗi đơn vị).
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    pgm.addColumn('sale_price_tier', {
        unit: { type: 'integer', references: 'res_unit', onDelete: 'SET NULL' },
    }, { ifNotExists: true });
};

exports.down = (pgm) => {
    pgm.dropColumn('sale_price_tier', 'unit', { ifExists: true });
};
