/**
 * Quyền của module XECA Kho vận (ADR XK-0009, SPEC §8b). id duy nhất toàn hệ thống — prefix kv_.
 *
 * Quyền = action: mỗi action của state machine (20 bước, gồm các thao tác nhỏ trong một bước) là một quyền
 * kv_bNN_<action>, sinh từ ACTIONS. Vai trò (vận hành, tài xế…) chỉ là role gom quyền — lib/roles.js tạo trong install().
 */
const {ACTIONS} = require('./lib/state-machine');

const pad = n => String(n).padStart(2, '0');

/** id quyền của một action: kv_b03_confirm, kv_b15_confirm… */
function stepPermId(def){
    return `kv_b${pad(def.step)}_${def.name}`;
}

// Nhãn hiển thị trên màn Role của Lilog — theo id quyền (test: mọi action phải có nhãn).
const STEP_TEXT = {
    kv_b01_ingest: 'b1/b14 · Nhận, sửa, huỷ yêu cầu; báo xuất kho, sửa lô, cấp tờ khai (tích hợp Lilog BTCOM)',
    kv_b00_add_note: 'Ghi chú trên đơn (Vận hành XECA)',
    kv_b03_confirm: 'b3 · Đối tác xác nhận yêu cầu chặng 1, chọn tài xế đối tác',
    kv_b03_reject: 'b3 · Đối tác từ chối yêu cầu chặng 1',
    kv_b03_reassign_sn: 'b3 · Đổi tài xế đối tác',
    kv_b03_set_receiver: 'b3 · Nhập / sửa người nhận tại bến',
    kv_b07_set_loose_packs: 'b7 · Nhập kiện gom lẻ chặng 1 trước khi tài xế nhận hàng (YCBS-03 Gói C)',
    kv_b04_schedule: 'b4 · Tài xế đối tác hẹn giờ lấy hàng',
    kv_b05_assign_hn: 'b5 · Phân công tài xế XECA',
    kv_b06_accept_hn: 'b6 · Tài xế XECA nhận việc',
    kv_b06_decline_hn: 'b6 · Tài xế XECA từ chối việc',
    kv_b07_pick_up: 'b7 · Nhận hàng tại kho tổng BTCOM (kèm ảnh tờ khai đã ký)',
    kv_b07_report_pickup_diff: 'b7 · Báo chênh lệch khi nhận hàng tại kho tổng',
    kv_b08_request_handover: 'b8 · Yêu cầu bàn giao tại bến',
    kv_b09_receive_handover: 'b9 · Đối tác nhận hàng tại bến',
    kv_b09_refuse_handover: 'b9 · Đối tác từ chối nhận tại bến (giai đoạn 2)',
    kv_b09_confirm_diff_report: 'b9 · Tài xế XECA xác nhận biên bản chênh lệch tại bến',
    kv_b10_start_transit: 'b10 · Bắt đầu chở về kho trung chuyển',
    kv_b11_request_stock_in: 'b11 · Tới kho trung chuyển, yêu cầu nhập',
    kv_b12_stock_in: 'b12–b13 · Nhập kho trung chuyển',
    kv_b12_report_weight_diff: 'b12 · Báo lệch khối lượng cân mẫu',
    kv_b15_confirm: 'b15 · Đối tác xác nhận yêu cầu chặng 2',
    kv_b15_reject: 'b15 · Đối tác từ chối yêu cầu chặng 2',
    kv_b15_propose_lot_change: 'b15 · Đề xuất đổi lô',
    kv_b16_assign_trip: 'b16 · Gắn yêu cầu vào chuyến giao bưu điện',
    kv_b16_unassign_trip: 'b16 · Gỡ yêu cầu khỏi chuyến',
    kv_b16_manage_trip: 'b16 · Tạo, sửa, đóng chuyến giao bưu điện',
    kv_b17_print_px: 'b17 · In phiếu xuất kho 03 liên',
    kv_b17_set_packs: 'b17 · Nhập kiện gom lẻ, sửa tổng số kiện chặng 2 (YCBS-03 Gói C)',
    kv_b17_receive_px: 'b17 · Tài xế nhận phiếu xuất kho',
    kv_b17_ship: 'b17 · Xuất kho trung chuyển',
    kv_b18_deliver: 'b18 · Giao bưu điện',
    kv_b18_delivery_failed: 'b18 · Giao không được (bưu điện đóng cửa / không có người)',
    kv_b18_return_to_warehouse: 'b18 · Trả về kho',
    kv_b19_complete: 'b19 · Hoàn tất, nộp biên bản giao',
    kv_b20_archive: 'b20 · Đã nhận 02 liên',
    kv_b20_receive_copy3: 'b20 · XECA đã nhận liên 3',
};

const arr = {
    VIEW: {text: 'Xem yêu cầu, chuyến của chủ hàng được gán', id: 'kv_view'},
    VIEW_ALL: {text: 'Xem yêu cầu, chuyến của mọi chủ hàng', id: 'kv_view_all'},
    DRIVER: {text: 'Dùng app tài xế (việc được gán cho mình)', id: 'kv_driver'},
    MANAGE: {text: 'Quản trị cấu hình XECA Kho vận (kho trung chuyển, outbox, thiết bị)', id: 'kv_manage'},
    INGEST: {text: STEP_TEXT.kv_b01_ingest, id: 'kv_b01_ingest'},
    MANAGE_TRIP: {text: STEP_TEXT.kv_b16_manage_trip, id: 'kv_b16_manage_trip'},
    // YCBS-01 (SPEC-ycbs01 §7, §9)
    PRICE_BTCOM: {text: 'Xem đơn giá dịch vụ BTCOM → XECA', id: 'kv_price_btcom'},
    PRICE_PARTNER: {text: 'Xem đơn giá XECA → đối tác', id: 'kv_price_partner'},
    BILLING: {text: 'Đối soát: xem, chốt, xuất bảng kê; ghi dòng điều chỉnh', id: 'kv_billing'},
    STATEMENT_BTCOM: {text: 'Xác nhận bảng kê XECA – BTCOM', id: 'kv_statement_btcom'},
    STATEMENT_PARTNER: {text: 'Xác nhận bảng kê XECA – đối tác', id: 'kv_statement_partner'},
    TARIFF: {text: 'Sửa bảng giá', id: 'kv_tariff_manage'},
    CALENDAR: {text: 'Sửa lịch ngày lễ, phiên bản app tối thiểu', id: 'kv_calendar_manage'},
    SUPPORT: {text: 'Hỗ trợ: đặt lại mật khẩu, thử thông báo đẩy, cấu hình kho trung chuyển, Telegram', id: 'kv_support'},
};

// Mỗi action → một quyền. Key = id viết hoa (KV_B03_CONFIRM) để màn Role liệt kê.
for (const def of Object.values(ACTIONS)){
    const id = stepPermId(def);
    if (!arr[id.toUpperCase()]) arr[id.toUpperCase()] = {text: STEP_TEXT[id] || id, id};
}

// Không liệt kê trên màn Role (không phải quyền): hàm tiện ích.
Object.defineProperty(arr, 'stepPermId', {value: stepPermId, enumerable: false});
Object.defineProperty(arr, 'STEP_TEXT', {value: STEP_TEXT, enumerable: false});

module.exports = arr;
