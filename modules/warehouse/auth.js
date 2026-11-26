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
    MANAGE: {text: "Quản trị", id: "wh_manage"},
    DELETE: {text: "Xóa phiếu", id: "wh_del"},
    VIEW: {text: "Xem", id: "wh_view"},
    INV_CREATE: {text: "Tạo phiếu", id: "wh_inv_create"},
    INV_CREATE_ITF: {text: "Tạo phiếu điều chuyển", id: "wh_inv_itf"},
    INV_INBOUND: {text: "Nhập kho", id: "wh_inv_inbound"},
    INV_OUTBOUND: {text: "Xuất kho", id: "wh_inv_outbound"},
    INV_SHIP: {text: "Xác nhận ship", id: "wh_inv_ship"},
    INV_SHIPPABLE: {text: "Xác nhận có thể xuất kho", id: "wh_inv_shippable"},
    INV_RECEIVE: {text: "Xác nhận nhập kho", id: "wh_inv_receive"},
    INV_INTERNAL_SHIP: {text: "Chuyển kho nội bộ", id: 'wh_inv_internal_ship'},
    INV_SELECT_DATE: {text: "Chọn ngày xuất/nhập", id: 'wh_inv_select_date'},
    INV_CANCEL: {text: "Hủy phiếu (cho chủ hàng)", id: 'wh_inv_cancel'},
    INV_CANCEL_LINE: {text: "Hủy dòng chưa xuất", id: 'wh_inv_cancel_line'},
    INV_CLOSE_SHORTAGE: {text: "Chốt chênh lệch điều chuyển (hao hụt)", id: 'wh_inv_close_shortage'},
    ALL_WAREHOUSE: {text: "Gắn tất cả các kho", id: 'wh_all_warehouse'},
    INV_INSTOCK: {text: "Xem tồn kho", id: 'wh_view_instock'},
    REPORT_XNT: {text: "Báo cáo xuất nhập tồn", id: 'wh_report_xnt'},
    REPORT_CARD: {text: "Báo cáo thẻ kho", id: 'wh_report_card'},
    REPORT_CONFIG: {text: "Cấu hình báo cáo tồn kho", id: 'wh_report_config'},
    ALL_STORER: {text: "Gắn tất cả chủ hàng", id: "wh_all_storer"},
    GEN_BARCODE: {text: "Sinh mã barcode", id: "wh_gen_barcode"},
    CUST_WRITE: {text: "Thêm khách hàng", id: "wh_customer"},
    CUST_VIEW: {text: "Xem khách hàng", id: "wh_customer_view"},
    CUST_MERGE: {text: "Gộp khách hàng trùng", id: "wh_customer_merge"},
    VIEW_PRICE: {text: "Xem đơn giá nhập OEM", id: "wh_view_price_oem"},
    COMBO_CREATE: {text: "Tạo đơn tách/gộp combo", id: "wh_combo_create"},
    COMBO_VIEW: {text: "Xem đơn tách/gộp combo", id: "wh_combo_view"},
    COST_VIEW: {text: "Xem chi phí kho", id: "wh_cost_view"},
    COST_MANAGE: {text: "Quản lý chi phí kho", id: "wh_cost_manage"},
};

module.exports = arr;