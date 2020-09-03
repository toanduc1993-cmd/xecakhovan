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
    MANAGE: {text: "Quản trị", id: "sale_manage"},
    VIEW: {text: "Xem", id: "sale_view"},
    POS_CREATE_ORDER: {text: "POS - Tạo đơn hàng", id: "sale_pos_order"},
    ORDER_CONFIRM: {text: "Xác nhận đơn hàng", id: "sale_order_confirm"},
    ORDER_CONFIRM1: {text: "Xác nhận đơn hàng", id: "sale_order_confirm1"},
    ORDER_CONFIRM2: {text: "Xác nhận đơn hàng", id: "sale_order_confirm2"},
    ORDER_CANCEL: {text: "Hủy đơn hàng", id: "sale_order_cancel"},
    ORDER_COMPLETE: {text: "Hoàn thành đơn hàng", id: "sale_order_complete"},
};

module.exports = arr;