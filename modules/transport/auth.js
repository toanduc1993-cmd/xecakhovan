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
    MANAGE: {text: "Quản trị", id: "tp_manage"},
    VIEW: {text: "Xem", id: "tp_view"},
    CREATE_ORDER: {text: "Tạo vận đơn", id: "tp_create_torder"},
    DELETE: {text: "Xóa vận đơn", id: "tp_delete"},
    STATUS_READY: {text: "Chuẩn bị đơn hàng", id: "tp_status_20"},
    STATUS_COMPLETED: {text: "Hoàn thành vận đơn", id: "tp_status_80"},
    STATUS_CANCEL: {text: "Hủy vận đơn", id: "tp_status_99"},
    TRIP: {text: "Quản lý chuyến", id: "tp_trip"},
    TRIP_VIEW: {text: "Xem chuyến", id: "tp_trip_view"},
    TRIP_PICK: {text: "Chuyến - Lấy hàng", id: "tp_trip_pick"},
    TRIP_DROP: {text: "Chuyến - Giao hàng", id: "tp_trip_drop"},
    TRIP_COMPLETE: {text: "Chuyến - Hoàn thành", id: "tp_trip_co"},
    ALL_STORER: {text: "Gắn toàn bộ chủ hàng", id: 'wh_all_storer'},
    REPORT_SHIPPER: {text: "Báo cáo - Lái xe & Phụ xe", id: 'tp_report_shipper'},
    TRIP_VIEW_ALL: {text: "Xem tất cả các chuyến", id: 'tp_trip_view_all'},
    TRIP_DRIVER_VIEW: {text: "Xem theo lái xe", id: 'tp_trip_driver-view'},
    UPDATE_ORDER_CARRIER: {text: "Quản lí thông tin đơn vị vận chuyển", id: 'tp_order_carrier'},
    COST_VIEW: {text: "Xem chi phí vận chuyển", id: 'tp_cost_view'},
    COST_MANAGE: {text: "Quản lý chi phí vận chuyển", id: 'tp_cost_manage'},
    ROUTE_MANAGE: {text: "Tạo tuyến", id: 'tp_settings_routes'},
    ROUTE_DELETE: {text: "Xóa tuyến", id: 'tp_settings_routes_delete'},
};

module.exports = arr;