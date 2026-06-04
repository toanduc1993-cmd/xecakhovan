/**
 * F9/QD-09 — Thêm photo_taken_at vào rt_visit để bước check-in trong luồng viếng thăm
 * áp validator ảnh (chống ảnh chụp sẵn) giống bt.saleman/checkin. checkin_photo (photo_id) đã có sẵn.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    pgm.addColumn('rt_visit', {
        photo_taken_at: { type: 'timestamptz' },
    });
};

exports.down = (pgm) => {
    pgm.dropColumn('rt_visit', 'photo_taken_at');
};
