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
    MANAGE: {text: "Quản trị", id: "pu_manage"},

    VIEW_ORDER: {text: "Xem đơn hàng", id: "pu_order_list"},
    CREATE_ORDER: {text: "Tạo đơn", id: "pu_create_order"},
    DELETE_ORDER: {text: "Xóa đơn", id: "pu_delete"},
    ORDER_CONFIRM: {text: "Xác nhận đơn", id: "pu_order_confirm"},
    ORDER_CANCEL: {text: "Hủy đơn", id: "pu_order_cancel"},
    ORDER_COMPLETE: {text: "Đóng đơn", id: "pu_order_complete"},
    ORDER_APPROVE: {text: "Duyệt đơn", id: "pu_order_approve"},
    ORDER_RECEIVED: {text: "Xác nhận nhập kho", id: "pu_order_received"},

    CREATE_REQUEST: {text: "Yêu cầu nhập kho", id: "pu_request"},
    CANCEL_REQUEST: {text: "Thu hồi yêu cầu nhập kho", id: "pu_request_cancel"},
    SOURCE_LIMIT: {text: "Xem hàng tồn kho thấp", id: "pu_source_limit"},
    VIEW_PRICE: {text: "Xem giá nhập", id: "pu_view_price"},

    CHANGE_REQUEST_PRICE: {text: "Chỉnh giá khi nhập kho", id: "pu_change_request_price"},

    RISK_VIEW: {text: "Xem kiểm soát rủi ro tồn kho", id: "pu_risk_view"},
    RISK_SAVE: {text: "Lưu giải trình rủi ro tồn kho", id: "pu_risk_save"},

    PLAN_VIEW: {text: "Xem kế hoạch đặt hàng", id: "pu_plan_view"},
    PLAN_SAVE: {text: "Lưu kế hoạch đặt hàng", id: "pu_plan_save"},
    PLAN_HISTORY: {text: "Xem lịch sử thao tác kế hoạch", id: "pu_plan_history"},

    LIA_PAID: {text: "Thanh toán công nợ", id: "pu_lia_pay"},
    LIA_VIEW: {text: "Xem công nợ", id: "pu_liabilities_list"},
    LIA_UPDATE: {text: "Cập nhật công nợ", id: "pu_lia_update"},
    LIA_CANCEL: {text: "Hủy công nợ", id: "pu_lia_cancel"},
    //xu ly hang tra lai
    RT_CREATE: {text: "Lập phiếu trả hàng", id: "pu_rt_create"},
    RT_COMPLETE: {text: "Hoàn thành trả hàng", id: "pu_rt_complete"},
    RT_CANCEL: {text: "Hủy trả hàng", id: "pu_rt_cancel"},

};

module.exports = arr;