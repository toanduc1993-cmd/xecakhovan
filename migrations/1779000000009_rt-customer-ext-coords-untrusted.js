/**
 * DMS · Cờ "toạ độ không đáng tin" cho điểm bán.
 *
 * Bối cảnh: dữ liệu cũ lưu toạ độ trên res_address DÙNG CHUNG (find_or_create tái sử dụng theo
 * ward_id+line1 — line1 rỗng từ import → cả xã chung 1 bản ghi). KH trong nhóm dùng chung mang
 * toạ độ của KH khác → gần như chắc chắn SAI. Màn "Rà soát toạ độ" đánh dấu nhóm này
 * coords_untrusted=true → helper customerCoords KHÔNG fallback address nữa, App hiện
 * "chưa có toạ độ" để sale đi lấy tại chỗ. Sale/admin cập nhật toạ độ thật → cờ tự về false.
 *
 * Thay đổi AN TOÀN: chỉ ADD 1 cột boolean default false. down: bỏ cột.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    pgm.addColumns('rt_customer_ext', {
        coords_untrusted: { type: 'boolean', notNull: true, default: false },
    });
};

exports.down = (pgm) => {
    pgm.dropColumns('rt_customer_ext', ['coords_untrusted']);
};
