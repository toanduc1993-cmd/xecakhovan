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
    MANAGE: {text: "Quản trị", id: "oem_manage"},
    VIEW_ORDER: {text: "Xem đơn mua", id: "oem_view_order"},
    CREATE_ORDER: {text: "Tạo đơn mua", id: "oem_create_order"},
    REQUEST_INV: {text: "Yêu cầu nhập kho", id: "oem_request_inventory"},
    ORDER_SPLIT: {text: "Tách đơn", id: "oem_order_split"},
};

module.exports = arr;