/**
 * Lỗi nghiệp vụ có mã (SPEC 4.2). message = mã để app/tích hợp máy-đọc; details = mô tả.
 * API Lilog trả error.message + error.details (modules/api/api.js).
 */
class KvError extends Error {
    constructor(code, details){
        super(code);
        this.code = code;
        this.details = Array.isArray(details) ? details : (details ? [details] : []);
    }
}

const CODES = {
    NOT_FOUND: 'NOT_FOUND',
    INVALID_ACTION: 'INVALID_ACTION',
    INVALID_TRANSITION: 'INVALID_TRANSITION',
    FORBIDDEN_ROLE: 'FORBIDDEN_ROLE',
    VERSION_CONFLICT: 'VERSION_CONFLICT',
    VALIDATION: 'VALIDATION',
    LOCKED: 'LOCKED',
    OP_ID_REUSED: 'OP_ID_REUSED',
    // b9 đến trước b8 (hai tài xế cùng ngoại tuyến tại bến): app giữ thao tác, gửi lại sau (SPEC §6.3).
    WAITING_COUNTERPART: 'WAITING_COUNTERPART',
    // Chặng 1 sau b7: Lilog BTCOM chưa xuất kho xong (picked_up chưa gửi thành công) — app giữ thao tác, gửi lại sau (SPEC §3.1).
    WAITING_SOURCE: 'WAITING_SOURCE',
    // App tài xế thấp hơn phiên bản tối thiểu (YCBS-01 §12.3): app hiện màn hình buộc cập nhật.
    UPGRADE_REQUIRED: 'UPGRADE_REQUIRED',
    // Trùng nghiệp vụ, vd phiếu xuất kho đã gắn một lệnh giao đang mở (YCBS-01 §5.6).
    CONFLICT: 'CONFLICT',
    // Máy chủ thiếu phông Tinos: không in chứng từ (YCBS-03 gói A, lib/print.js).
    PRINT_FONT_MISSING: 'PRINT_FONT_MISSING',
};

module.exports = {KvError, CODES};
