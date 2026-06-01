/**
 * Tính khoảng thời gian (phút) — logic thuần dùng cho worked_minutes (chấm công)
 * và duration_minutes (viếng thăm). Trả 0 nếu thiếu/không hợp lệ/âm.
 */
const moment = require('moment');

function diffMinutes(from, to) {
    if (!from || !to) return 0;
    const a = moment(from);
    const b = moment(to);
    if (!a.isValid() || !b.isValid()) return 0;
    const m = b.diff(a, 'minutes');
    return m > 0 ? m : 0;
}

module.exports = {
    diffMinutes,
    computeWorkedMinutes: diffMinutes,
    computeDurationMinutes: diffMinutes,
};
