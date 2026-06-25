/**
 * lib/kpi_eval.js — Chấm KPI sau khi rút gọn: CHỈ còn % đạt. THUẦN, KHÔNG DB.
 *
 * Đánh giá mỗi KPI = % đạt = thực đạt / chỉ tiêu × 100 (làm tròn 1 chữ số).
 * Đã bỏ: điều kiện đạt, công thức, xếp loại theo thang, điểm tổng/trọng số.
 *
 * - evaluate(assignment, actual) → { missing, pct }.
 *   missing = không có actual.value. pct = target>0 ? value/target×100 : 0.
 * - fmt(n): định dạng số kiểu Việt Nam (excel + UI dùng).
 */

/** Định dạng số kiểu Việt Nam (250000000 → "250.000.000"), không phụ thuộc locale ICU. */
function fmt(n) {
    const num = Number(n);
    if (n === null || n === undefined || Number.isNaN(num)) {
        return String(n);
    }
    const neg = num < 0 ? '-' : '';
    const [int, dec] = String(Math.abs(num)).split('.');
    const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return neg + grouped + (dec ? ',' + dec : '');
}

function round1(x) {
    return Math.round(x * 10) / 10;
}

/**
 * Chấm một KPI: evaluate(assignment, actual) → { missing, pct }.
 * - pct = value/target×100 làm tròn 1 chữ số; target ≤ 0 → 0.
 * - actual thiếu (null hoặc không có value) → { missing: true, pct: null }.
 */
function evaluate(assignment, actual) {
    if (!assignment || typeof assignment !== 'object') {
        throw new Error('evaluate() cần assignment');
    }
    const missing = !actual || actual.value === undefined || actual.value === null;
    if (missing) {
        return { missing: true, pct: null };
    }
    const value = Number(actual.value);
    const target = Number(assignment.target);
    const pct = target > 0 ? round1((value / target) * 100) : 0;
    return { missing: false, pct };
}

module.exports = { evaluate, fmt };
