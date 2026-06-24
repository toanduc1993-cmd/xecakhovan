/**
 * Dashboard tổng hợp — helper thuần (E-BE-8A). So sánh kỳ + trạng thái online NV.
 */
const moment = require('moment');

/** So sánh giá trị kỳ này vs kỳ trước → { delta, pct } (pct làm tròn 1 chữ số). */
function pctDelta(cur, prev) {
    const c = Number(cur) || 0;
    const p = Number(prev) || 0;
    const delta = Math.round((c - p) * 100) / 100;
    let pct = 0;
    if (p !== 0) pct = Math.round(((c - p) / Math.abs(p)) * 1000) / 10;
    else if (c !== 0) pct = 100;
    return { delta, pct };
}

/** Gói 1 chỉ số: { value, prev, delta, pct }. */
function metric(value, prev) {
    return Object.assign({ value: Number(value) || 0, prev: Number(prev) || 0 }, pctDelta(value, prev));
}

/** Các mốc kỳ: hôm nay/hôm qua, tháng này/tháng trước (Date). */
function ranges(now) {
    const n = now ? moment(now) : moment();
    return {
        today: { from: n.clone().startOf('day').toDate(), to: n.clone().endOf('day').toDate() },
        yesterday: { from: n.clone().subtract(1, 'day').startOf('day').toDate(), to: n.clone().subtract(1, 'day').endOf('day').toDate() },
        month: { from: n.clone().startOf('month').toDate(), to: n.clone().endOf('day').toDate() },
        last_month: { from: n.clone().subtract(1, 'month').startOf('month').toDate(), to: n.clone().subtract(1, 'month').endOf('month').toDate() },
    };
}

/** NV online nếu bản ghi track mới nhất trong ngưỡng (giây). */
function isOnline(lastAt, thresholdSec, now) {
    if (!lastAt) return false;
    const diff = moment(now || undefined).diff(moment(lastAt), 'seconds');
    return diff >= 0 && diff <= thresholdSec;
}

module.exports = { pctDelta, metric, ranges, isOnline };
