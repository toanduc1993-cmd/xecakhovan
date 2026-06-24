/**
 * R-BE-7 (D7) — Thêm check_out_photo cho rt_attendance (selfie lúc ra ca, Contract §3.2).
 * check_out trước đó bỏ qua photo_id do thiếu cột.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    pgm.addColumn('rt_attendance', { check_out_photo: { type: 'varchar(250)' } });
};

exports.down = (pgm) => {
    pgm.dropColumn('rt_attendance', 'check_out_photo');
};
