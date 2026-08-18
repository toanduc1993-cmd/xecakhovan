/**
 * wh_storer_user — UNIQUE (storer, party).
 *
 * Bảng chỉ là map "chủ hàng ↔ party", trùng lặp luôn là dữ liệu sai. Vì thiếu ràng buộc này,
 * một cặp bị gán 2 lần đã làm mọi truy vấn JOIN sang bảng để lọc phạm vi chủ hàng nhân đôi
 * kết quả — nặng nhất là base.findById (yêu cầu đúng 1 bản ghi) ném
 * "Cannot find pu.order with id N" khi lưu đơn mua, dù đơn tồn tại và user CÓ quyền.
 *
 * DDL thuần — migration này KHÔNG đụng dữ liệu. Dòng trùng cũ phải dọn TRƯỚC bằng script
 * code hoá `modules/warehouse/scripts/dedupe-storer-user.js` (dry-run mặc định, cần --apply),
 * nếu không lệnh CREATE UNIQUE INDEX bên dưới sẽ fail. Dòng trùng MỚI không thể phát sinh:
 * wh.storer.user.write() đã chặn tại nguồn.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    pgm.createIndex('wh_storer_user', ['storer', 'party'], {
        name: 'wh_storer_user_storer_party_uniq',
        unique: true,
        ifNotExists: true,
    });
};

exports.down = (pgm) => {
    pgm.dropIndex('wh_storer_user', ['storer', 'party'], {
        name: 'wh_storer_user_storer_party_uniq',
        ifExists: true,
    });
};
