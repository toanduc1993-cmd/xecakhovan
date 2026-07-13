/**
 * Lịch đi tuyến theo ngày — logic thuần (Contract §2.1).
 * weekday: 1..7 (T2..CN) khớp moment.isoWeekday(); [] hoặc chứa 0 = không giới hạn (mọi ngày).
 */
const moment = require('moment');
const { haversineMeters } = require('./geo');

function isScheduledOn(line, date) {
    const days = Array.isArray(line.weekdays) ? line.weekdays : [];
    if (days.length === 0 || days.includes(0)) return true;
    const wd = moment(date).isoWeekday();
    return days.includes(wd);
}

/**
 * Lọc các dòng tuyến active & đến lịch trong ngày.
 * @param {Array} lines
 * @param {string} date
 * @param {Set<number>} [unlimitedRouteIds] id tuyến "Không giới hạn" → mọi line của tuyến đó
 *        đến lịch MỌI ngày (bỏ qua weekdays cấp line).
 */
function scheduledLines(lines, date, unlimitedRouteIds) {
    const unlimited = unlimitedRouteIds instanceof Set ? unlimitedRouteIds : null;
    return (lines || []).filter((l) => l.active !== false
        && ((unlimited && unlimited.has(l.route)) || isScheduledOn(l, date)));
}

/**
 * Dựng 1 điểm cần thăm theo Contract §2.1.
 * @param {object} line dòng tuyến
 * @param {object} cust { lat, lng, address_text }
 * @param {object} meta { visited, last_visit_at, checkin_today?, checkout_today?, origin?{lat,lng} }
 */
function shapeTodayPoint(line, cust, meta = {}) {
    cust = cust || {};
    const lat = cust.lat ?? null;
    const lng = cust.lng ?? null;
    let distance_m = null;
    if (meta.origin && meta.origin.lat != null && meta.origin.lng != null && lat != null && lng != null) {
        distance_m = haversineMeters(meta.origin.lat, meta.origin.lng, lat, lng);
    }
    return {
        route_line: line.id,
        customer: line.customer,
        sequence: line.sequence,
        freq: line.freq,
        name: cust.name ?? null,
        lat,
        lng,
        address_text: cust.address_text || '',
        visited: meta.visited === true,
        last_visit_at: meta.last_visit_at || null,
        // Cờ trạng thái theo NGÀY từ server (field MỚI, thêm không đổi contract cũ) — App dựng lại
        // đúng trạng thái sau khi đổi máy/cài lại, không phải suy từ phiên viếng thăm local:
        // checkin_today = có visit hôm nay (chưa huỷ); checkout_today = visit đó đã đóng (check-out).
        checkin_today: meta.checkin_today === true,
        checkout_today: meta.checkout_today === true,
        distance_m,
    };
}

module.exports = { isScheduledOn, scheduledLines, shapeTodayPoint };
