/**
 * Tham số hiển thị của ảnh nền đầu trang chủ App Member (position = 'home_header').
 *
 *   blur_sigma      — độ mờ Gaussian của ảnh nền, 0..30 (0 = ảnh nét)
 *   overlay_opacity — độ đậm lớp gradient xanh phủ lên ảnh, 0..100 (%)
 *
 * Lưu INTEGER (không FLOAT) cho dễ nhập ở form quản trị; app tự quy đổi opacity về 0..1.
 * Mặc định 6 / 55 = đúng giá trị app đang hard-code, nên banner đã cấu hình không đổi hình.
 * Hai cột chỉ có tác dụng với banner home_header; banner carousel bỏ qua.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    // ifNotExists: một số môi trường tạo schema bằng model sync() thay vì migration.
    pgm.addColumns('bt_member_banner', {
        blur_sigma: { type: 'integer', notNull: true, default: 6 },
        overlay_opacity: { type: 'integer', notNull: true, default: 55 },
    }, { ifNotExists: true });
};

exports.down = (pgm) => {
    pgm.dropColumns('bt_member_banner', ['blur_sigma', 'overlay_opacity'], { ifExists: true });
};
