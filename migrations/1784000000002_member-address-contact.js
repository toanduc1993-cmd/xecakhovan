/**
 * Người nhận gắn theo TỪNG địa chỉ giao của thành viên.
 *
 * Trước đây tên/SĐT liên hệ nằm ở wh_customer (1 giá trị cho cả tài khoản) nên member có nhiều
 * điểm giao không khai báo được người nhận riêng. Đưa vào bt_member_address để lúc tạo đơn lấy
 * đúng người nhận của địa chỉ đã chọn.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    pgm.addColumns('bt_member_address', {
        contact_name: { type: 'varchar(150)' },   // null ⇒ fallback tên khách hàng
        contact_number: { type: 'varchar(50)' },  // null ⇒ fallback SĐT khách hàng
    }, { ifNotExists: true });
};

exports.down = (pgm) => {
    pgm.dropColumns('bt_member_address', ['contact_name', 'contact_number']);
};
