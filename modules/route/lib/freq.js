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

/**
 * Map tần suất F* (số lần/tháng) → 4 ô tuần W1–W4 trong tháng (cách DMS hiển thị).
 * Quy ước rải đều: F1 → tuần 1; F2 → tuần 1 & 3 (cách tuần); F4/F8 → cả 4 tuần.
 * Chỉ ĐỔI CÁCH HIỂN THỊ — không thay đổi dữ liệu F* ở rt.route.line.
 * @param {string} freq 'F1'|'F2'|'F4'|'F8' (hoặc giá trị lạ → 4 ô false)
 * @returns {boolean[]} [W1, W2, W3, W4]
 */
function freqToWeeks(freq) {
    const n = freqPerMonth(freq);
    if (n >= 4) return [true, true, true, true];   // F4, F8 → mọi tuần
    if (n === 2) return [true, false, true, false]; // F2 → tuần 1 & 3
    if (n === 1) return [true, false, false, false]; // F1 → tuần 1
    return [false, false, false, false];            // không rõ tần suất
}

module.exports = { FREQ, isValidFreq, freqPerMonth, normalizeWeekdays, freqToWeeks };
