/**
 * A1 (đợt 2 yêu cầu KH) — cột wh_customer.tax_code đổi nghĩa "Mã số thuế" → "MST/CCCD":
 * nhận MST 10/13 số, CCCD 12 số và MST chi nhánh dạng 0123456789-001; rule chỉ chữ số + "-",
 * không giới hạn độ dài phía App. Cột đang là SHORT_STRING = varchar(50) → nới lên varchar(64)
 * (đủ dư cho mọi định dạng hiện hành, vẫn có trần để không nhận rác).
 *
 * Chỉ nới kiểu cột, KHÔNG đổi dữ liệu — an toàn chạy lại. down thu về varchar(50): giá trị đang
 * dài hơn 50 (nếu có) sẽ làm ALTER thất bại → cố ý, tránh cắt cụt dữ liệu âm thầm.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    pgm.alterColumn('wh_customer', 'tax_code', { type: 'varchar(64)' });
};

exports.down = (pgm) => {
    pgm.alterColumn('wh_customer', 'tax_code', { type: 'varchar(50)' });
};
