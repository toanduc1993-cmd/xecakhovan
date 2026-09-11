/**
 * A4 (đợt 2 yêu cầu KH — DMS) — sale_order.delivery_address: SNAPSHOT "Địa chỉ giao hàng" (text tự
 * do) chép từ hồ sơ đi tuyến rt_customer_ext.delivery_address lúc App Saleman TẠO đơn. KH đổi địa
 * chỉ sau đó không làm sai đơn cũ. Khác shipping_address (FK res.address = địa chỉ hành chính).
 *
 * Cột nullable, không default — đơn cũ giữ NULL (không suy ngược). Chỉ thêm cột, an toàn chạy lại.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    // ifNotExists: một số môi trường tạo schema bằng model sync() thay vì migration.
    pgm.addColumns('sale_order', {
        delivery_address: { type: 'varchar(1250)' },
    }, { ifNotExists: true });
};

exports.down = (pgm) => {
    pgm.dropColumns('sale_order', ['delivery_address'], { ifExists: true });
};
