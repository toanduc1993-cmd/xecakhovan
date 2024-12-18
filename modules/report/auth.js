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
    MANAGE: {text: "Quản trị", id: "rp_manage"},
    EDIT_SCRIPT: {text: "Edit script", id: "rp_edit_script"},
    VIEW: {text: "Xem", id: "rp_basic_form"},
    VIEW_ALL: {text: "Xem toàn bộ báo cáo", id: "rp_view_all"}, //xem các báo cáo mà không xác định phân quyền.
};

module.exports = arr;