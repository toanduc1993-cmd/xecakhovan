/**
 * Helper thuần cho pilot DMS (tier, ngày tuyến) — không phụ thuộc DB, dễ test.
 */
const moment = require('moment');

/** day_of_week 2..8 (T2=Mon..CN=Sun), khớp DMS visit_day. */
function dowOf(date) {
    return moment(date).isoWeekday() + 1; // Mon(1)->2 ... Sun(7)->8
}

/** Nhãn ngày: 2..7 → T2..T7, 8 → CN. */
function dowLabel(dow) {
    return dow === 8 ? 'CN' : 'T' + dow;
}

/**
 * Phân hạng KH theo doanh số trung bình tháng trong cửa sổ ngày.
 * @param {number} revenueInWindow tổng doanh số trong windowDays
 * @param {number} windowDays vd 90
 * @param {number} aMonthly ngưỡng tier A (VND/tháng)
 * @param {number} bMonthly ngưỡng tier B (VND/tháng)
 */
function classifyTier(revenueInWindow, windowDays, aMonthly, bMonthly) {
    const months = (windowDays || 90) / 30;
    const monthly = months > 0 ? (Number(revenueInWindow) || 0) / months : 0;
    if (monthly >= aMonthly) return 'A';
    if (monthly >= bMonthly) return 'B';
    return 'C';
}

module.exports = { dowOf, dowLabel, classifyTier };
