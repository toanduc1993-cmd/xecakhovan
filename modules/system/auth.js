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
    MANAGER: {text: "Quản lý", id: "sys_manage"},
    VIEW_AUDIT: {text: "Xem audit log", id: "sys_view_log"},
    SETTINGS: {text: "Cài đặt", id: "model_settings_write"},
    MANAGE_USER: {text: "Quản lý người dùng", id: "model_user_write"},
    SETTING_ROLES: {text: "Quản lý phân quyền", id: "model_role_write"},
    UPLOAD_FILES: {text: "Tải file lên", id: "sys_upload_file"},
    DELETE_FILES: {text: "Xóa file", id: "sys_remove_file"},
    MANAGE_SCHEDULE_TASKS: {text: "Scheduled Task", id: "sys_schedule_task"},
    MANAGE_SEQUENCE: {text: "Quản lý sequence", id: "sys_sequence"},
    MANAGE_PRINT_TEMPLATE: {text: "Quản lý mẫu in", id: "sys_printable"},
    MANAGE_ADDRESS: {text: "Xem/quản lý địa chỉ", id: "res_address"},
    //do not use this permission for navigation
    READ_REPORT_DATA: {text: "Báo cáo", id: "rp_read_data", exclude_navigation: true},
};

module.exports = arr;