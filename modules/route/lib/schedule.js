/**
 * Lịch đi tuyến theo ngày — logic thuần (Contract §2.1).
 * QUY ƯỚC LƯU (chốt 09/09): rt_route.visit_weekdays VÀ rt_route_line.weekdays đều 2..8 (2=T2 … 8=CN);
 * []/[0] = không chỉ định. Các hàm ở đây TRẢ 1..7 iso (khớp moment.isoWeekday() và payload App
 * route_lines.weekdays — App so với DateTime.weekday, App KHÔNG đổi); [] = mọi ngày.
 * Engine duy nhất: route_bridge.effectiveLineDays — file này chỉ bọc quy đổi 2..8 → 1..7.
 */
const moment = require('moment');
const { haversineMeters } = require('./geo');
const { effectiveLineDays, ALL_DAYS } = require('./route_bridge');

/**
 * THỨ HIỆU LỰC của một dòng tuyến, quy đổi sang 1..7 iso: = effectiveLineDays(route, line) (2..8);
 * đủ 7 ngày (ALL_DAYS) → [] (mọi ngày). Ngữ nghĩa: unlimited → mọi ngày · dòng có thứ → dòng
 * (ghi đè, không giao) · tuyến có thứ → tuyến · còn lại → mọi ngày.
 * @returns {number[]} 1..7 sắp tăng; [] = mọi ngày
 */
function effectiveWeekdays(line, route) {
    const days = effectiveLineDays(route || {}, line || {});
    if (days.length >= ALL_DAYS.length) return [];
    return days.map((d) => d - 1).sort((a, b) => a - b);
}

/**
 * Dòng có đến lịch ngày `date` không. Truyền `route` (bản ghi rt.route: unlimited, visit_weekdays)
 * → thứ hiệu lực dòng → tuyến; không truyền (chữ ký cũ) → chỉ xét weekdays cấp dòng, VẪN đọc 2..8.
 */
function isScheduledOn(line, date, route) {
    const days = effectiveWeekdays(line, route !== undefined ? route : null);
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
 * Bản sao các dòng với weekdays = THỨ HIỆU LỰC quy đổi 1..7 iso — payload sync route_lines xuống App
 * (App so với DateTime.weekday, không sửa App). DB vẫn lưu 2..8. Không mutate input.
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
