/**
 * Quyền của module XECA Kho vận (ADR XK-0004). id phải duy nhất toàn hệ thống — prefix kv_.
 */
const arr = {
    VIEW: {text: 'Xem yêu cầu vận chuyển', id: 'kv_view'},
    INTEGRATION: {text: 'Tích hợp - nhận yêu cầu từ Lilog BTCOM', id: 'kv_integration'},
    OPS_XECA: {text: 'Vận hành XECA (phân công tài xế Hà Nội)', id: 'kv_ops_xeca'},
    OPS_3PL: {text: 'Vận hành kho trung chuyển (đối tác) (xác nhận, nhập kho, gom chuyến)', id: 'kv_ops_3pl'},
    DRIVER: {text: 'Tài xế (đăng nhập app tài xế)', id: 'kv_driver'},
    // Loại tài xế — quyết định được làm bước nào và được gán vào đâu (phải kèm kv_driver).
    DRIVER_XECA: {text: 'Tài xế XECA — chặng Hà Nội (b6–b8)', id: 'kv_driver_xeca'},
    DRIVER_3PL: {text: 'Tài xế đối tác — bến, xe khách, kho, giao bưu điện (b4, b9–b11, b17–b19)', id: 'kv_driver_3pl'},
    MANAGE: {text: 'Quản trị XECA Kho vận', id: 'kv_manage'},
};
module.exports = arr;
