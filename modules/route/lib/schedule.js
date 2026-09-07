/**
 * Lịch đi tuyến theo ngày — logic thuần (Contract §2.1).
 * weekday: 1..7 (T2..CN) khớp moment.isoWeekday(); [] hoặc chứa 0 = không giới hạn (mọi ngày).
 */
const moment = require('moment');
const { haversineMeters } = require('./geo');

/**
 * THỨ HIỆU LỰC của một dòng tuyến (bug 07/09/2026: "Ngày đi tuyến (thứ)" cấp tuyến bị bỏ qua →
 * tuyến hôm nay/mục tiêu ngày cộng dồn mọi tuyến). Hai cấp lưu thứ, mã hoá KHÁC nhau:
 *   - dòng  rt_route_line.weekdays   : 1..7 iso (1 = T2) — dòng ghi đè tuyến
 *   - tuyến rt_route.visit_weekdays  : 2..8 (2 = T2..8 = CN); []/[0] = không giới hạn
 * Quy tắc: route.unlimited → [] (mọi ngày) · dòng có weekdays → dòng · tuyến có visit_weekdays
 * (không chứa 0) → quy đổi 2..8 → 1..7 · còn lại → [] (mọi ngày — hành vi cũ, không phá dữ liệu chưa cấu hình).
 * @returns {number[]} 1..7; [] = mọi ngày
 */
function effectiveWeekdays(line, route) {
    if (route && route.unlimited) return [];
    const lineWd = normIso(line && line.weekdays);
    if (lineWd.length) return lineWd;
    const routeWd = Array.isArray(route && route.visit_weekdays) ? route.visit_weekdays.map((d) => parseInt(d, 10)).filter(Number.isInteger) : [];
    if (!routeWd.length || routeWd.includes(0)) return [];
    return [...new Set(routeWd.filter((d) => d >= 2 && d <= 8).map((d) => d - 1))].sort((a, b) => a - b);
}

/** weekdays cấp dòng: int[] 1..7; rỗng/chứa 0 → [] (mọi ngày). */
function normIso(input) {
    const arr = Array.isArray(input) ? input.map((d) => parseInt(d, 10)).filter(Number.isInteger) : [];
    if (!arr.length || arr.includes(0)) return [];
    return [...new Set(arr.filter((d) => d >= 1 && d <= 7))].sort((a, b) => a - b);
}

/**
 * Dòng có đến lịch ngày `date` không. Truyền `route` (bản ghi rt.route: unlimited, visit_weekdays)
 * → dùng THỨ HIỆU LỰC; không truyền → hành vi cũ (chỉ weekdays cấp dòng).
 */
function isScheduledOn(line, date, route) {
    const days = route !== undefined ? effectiveWeekdays(line, route) : normIso(line && line.weekdays);
    if (days.length === 0) return true;
    const wd = moment(date).isoWeekday();
    return days.includes(wd);
}

/**
 * Lọc các dòng tuyến active & đến lịch trong ngày.
 * @param {Array} lines
 * @param {string} date
 * @param {Set<number>|Object} [routes]
 *   - Object map routeId → { unlimited, visit_weekdays } → THỨ HIỆU LỰC (dòng → tuyến → mọi ngày).
 *     Tuyến không có trong map → như không cấu hình (dòng → mọi ngày).
 *   - Set id tuyến "Không giới hạn" (chữ ký cũ, tương thích) → mọi line của tuyến đó đến lịch MỌI
 *     ngày, các dòng khác chỉ xét weekdays cấp dòng.
 */
function scheduledLines(lines, date, routes) {
    const unlimited = routes instanceof Set ? routes : null;
    const byId = routes && !(routes instanceof Set) && typeof routes === 'object' ? routes : null;
    return (lines || []).filter((l) => {
        if (l.active === false) return false;
        if (byId) return isScheduledOn(l, date, byId[l.route] || null);
        return (unlimited && unlimited.has(l.route)) || isScheduledOn(l, date);
    });
}

/**
 * Bản sao các dòng với weekdays = THỨ HIỆU LỰC (1..7) — dùng khi sync route_lines xuống App:
 * App đọc đúng cột `weekdays` nên tự đúng lịch mà không cần sửa App. Không mutate input.
 */
function applyEffectiveWeekdays(lines, routesById) {
    const byId = routesById || {};
    return (lines || []).map((l) => Object.assign({}, l, { weekdays: effectiveWeekdays(l, byId[l.route] || null) }));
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

module.exports = { isScheduledOn, scheduledLines, shapeTodayPoint, effectiveWeekdays, applyEffectiveWeekdays };
