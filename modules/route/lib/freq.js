/**
 * Tần suất viếng thăm (frequency) & ngày trong tuần — logic thuần, không phụ thuộc DB.
 * Enum khớp Contract §0: F1=1, F2=2, F4=4, F8=8 lần/tháng; weekday 1..7 (T2..CN) hoặc 0 = không giới hạn.
 */
const FREQ = { F1: 1, F2: 2, F4: 4, F8: 8 };

function isValidFreq(f) {
    return Object.prototype.hasOwnProperty.call(FREQ, f);
}

function freqPerMonth(f) {
    return FREQ[f] || 0;
}

/**
 * Chuẩn hoá danh sách thứ trong tuần: nhận mảng số 0..7, loại trùng/không hợp lệ, sắp tăng dần.
 * Nếu chứa 0 (không giới hạn) → trả [0].
 */
function normalizeWeekdays(input) {
    if (!Array.isArray(input)) return [];
    const set = new Set();
    for (const v of input) {
        const n = parseInt(v, 10);
        if (Number.isInteger(n) && n >= 0 && n <= 7) set.add(n);
    }
    if (set.has(0)) return [0];
    return [...set].sort((a, b) => a - b);
}

module.exports = { FREQ, isValidFreq, freqPerMonth, normalizeWeekdays };
