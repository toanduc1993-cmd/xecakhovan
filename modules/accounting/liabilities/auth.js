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
    MANAGE: {text: "Quản trị", id: "lia_manage"},

    VIEW: {text: "Xem", id: "lia_view"},
    PAYMENT: {text: "Thanh toán", id: "lia_payment"},
    PAYMENT_CANCEL: {text: "Hủy Thanh toán", id: "lia_payment_cancel"},
};

module.exports = arr;