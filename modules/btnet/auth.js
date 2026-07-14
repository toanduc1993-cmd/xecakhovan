/**
 * Định nghĩa dánh sách các phân quyền có thể được sử dụng trong module.
 * ID của mỗi mục phải là duy nhất trong toàn bộ hệ thống, do vậy id cần được 
 * prefix bởi trên module để đảm bảo tính duy nhất.
 * 
 * Text sẽ được dùng để hiện thị trong bảng phân quyền.
 * 
 * Constant permissions được định nghĩa để tiện cho việc lấy id của mỗi quyền khi
 * cần truy vấn.
 */
const arr = {
    MANAGE: {text: "Quản trị", id: "bt_manage"},
    VIEW: {text: "Truy cập", id: "bt_view"},
    CREATE_ORDER: {text: "Saleman - Tạo đơn", id: "bt_create_order"},
    // App BTNET Member (đặt hàng cho thành viên) — gán vào role của member user (ADR-0001).
    MEMBER: {text: "Thành viên - App đặt hàng", id: "bt_member"},
};

module.exports = arr;