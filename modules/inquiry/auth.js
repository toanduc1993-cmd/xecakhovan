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
    MANAGE: {text: "Quản trị", id: "inq_manage"},
    VIEW: {text: "Truy cập", id: "inq_view"},
    QUOTE: {text: "Tạo báo giá", id: "inq_quote"},
    ADD_PRICE: {text: "Thêm hỏi giá", id: "inq_price"},
    COMPLETE: {text: "Hoàn thành inquiry", id: "inq_complete"},
    APPROVE: {text: "Duyệt chọn sản phẩm", id: "inq_approve"},
    SUPPLIER: {text: "Tạo nhà cung cấp tạm", id: "inq_supplier"},
};

module.exports = arr;