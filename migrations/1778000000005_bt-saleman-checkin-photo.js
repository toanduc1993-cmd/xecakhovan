/**
 * D9 — Check-in điểm bán bắt buộc ảnh mới: thêm photo_id + photo_taken_at vào bt_saleman_checkin.
 * photo_taken_at để BE kiểm ảnh không quá cũ (chống ảnh chụp sẵn / chọn từ thư viện).
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    pgm.addColumn('bt_saleman_checkin', {
        photo_id: { type: 'varchar(250)' },
        photo_taken_at: { type: 'timestamptz' },
    });
};

exports.down = (pgm) => {
    pgm.dropColumn('bt_saleman_checkin', ['photo_id', 'photo_taken_at']);
};
