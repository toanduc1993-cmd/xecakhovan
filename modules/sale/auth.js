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

    CREATE_REQUEST: {text: "Tạo yêu cầu xuất kho", id: "sale_create_request"},
    CANCEL_REQUEST: {text: "Sửa yêu cầu xuất kho", id: "sale_cancel_request"},

    VIEW_ORDER: {text: "Xem đơn hàng", id: "sale_order_list"},
    CREATE_ORDER: {text: "Tạo đơn", id: "sale_create_order"},
    DELETE_ORDER: {text: "Xóa đơn", id: "sale_delete"},
    ORDER_CONFIRM: {text: "Xác nhận đơn", id: "sale_order_confirm"},
    ORDER_CANCEL: {text: "Hủy đơn", id: "sale_order_cancel"},
    ORDER_COMPLETE: {text: "Đóng đơn", id: "sale_order_complete"},
    ORDER_ISSUED: {text: "Xác nhận xuất kho", id: "sale_order_issued"},
    ORDER_ISSUE_INVOICE: {text: "Xác nhận xuất HĐ", id: "sale_issue_invoice"},
    
    ORDER_CONFIRM_PAYMENT: {text: "Xác nhận thanh toán", id: "sale_order_confirm_payment"},
    ORDER_APPROVE: {text: "Duyệt đơn", id: "sale_order_approve"},

    QUOTE_CREATE: {text: "Tạo báo giá", id: "sale_quote_c"},
    QUOTE_VIEW: {text: "Xem báo giá", id: "sale_quote_r"},
    QUOTE_APPROVE: {text: "Duyệt báo giá", id: "sale_quote_approve"},
    QUOTE_DELETE: {text: "Xóa báo giá", id: "sale_quote_d"},
    ALL_STORER: {text: "Gắn toàn bộ chủ hàng", id: 'sale_all_storer'},
    SPLIT: {text: "Tách đơn hàng", id: 'sale_split'},
    MANAGE_CUSTOMER: {text: "Quản lý khách hàng", id: "sale_customer"},
    CUST_VIEW: {text: "Xem khách hàng", id: "wh_customer_view"},
    PRICE: {text: "QL bảng giá", id: "sale_price"},

    LIA_VIEW: {text: "Xem công nợ", id: "sale_liabilities_list"},
    LIA_UPDATE: {text: "Cập nhật công nợ", id: "sale_lia_update"},
    LIA_PAID: {text: "Thanh toán công nợ", id: "sale_lia_paid"},
    LIA_CANCEL: {text: "Hủy công nợ", id: "sale_lia_cancel"},

    PRO_MANAGE: {text: "Quản lý khuyến mãi", id: "sale_promotion"},
    CUST_MANAGE: {text: "Quản lý nhóm khách hàng", id: "sale_customer"},

    GT_REPORT: {text: "Báo cáo GTMT", id: "sale_gt_report"},

    RETURN_SELECT_DATE: {text: "Trả hàng - Chọn ngày trả hàng", id: "sale_return_select_date"},
    RETURN_APPROVE: {text: "Duyệt trả hàng", id: "sale_return_approve"},
};

module.exports = arr;