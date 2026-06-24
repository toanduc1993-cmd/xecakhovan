/**
 * Phát hiện cảnh báo giám sát — logic thuần (Contract §0 alert_type:
 * no_checkin · wrong_route · idle · out_of_zone). Worker Bull gọi các hàm này (E-BE-6.1).
 */
const moment = require('moment');
const { haversineMeters } = require('./geo');

const ALERT = { NO_CHECKIN: 'no_checkin', WRONG_ROUTE: 'wrong_route', IDLE: 'idle', OUT_OF_ZONE: 'out_of_zone' };

/**
 * Dừng bất thường: chuỗi điểm GPS nằm trong bán kính nhỏ suốt >= minMinutes.
 * @returns {object|null} { type:'idle', info } hoặc null
 */
function detectIdle(points, minMinutes, radiusM) {
    if (!Array.isArray(points) || points.length < 2) return null;
    const sorted = points.slice().sort((a, b) => moment(a.at).valueOf() - moment(b.at).valueOf());
    const first = sorted[0];
    const allClose = sorted.every((p) => {
        const d = haversineMeters(first.lat, first.lng, p.lat, p.lng);
        return d !== null && d <= radiusM;
    });
    if (!allClose) return null;
    const minutes = moment(sorted[sorted.length - 1].at).diff(moment(first.at), 'minutes');
    if (minutes < minMinutes) return null;
    return { type: ALERT.IDLE, info: { from: first.at, to: sorted[sorted.length - 1].at, minutes, lat: first.lat, lng: first.lng } };
}

/**
 * Ra ngoài vùng: điểm hiện tại cách MỌI điểm bán được giao > maxDistanceM.
 * @param {{lat,lng}} point
 * @param {Array<{lat,lng}>} allowedPoints điểm bán thuộc tuyến của sale
 */
function detectOutOfZone(point, allowedPoints, maxDistanceM) {
    if (!point || !Array.isArray(allowedPoints) || allowedPoints.length === 0) return null;
    let min = Infinity;
    for (const c of allowedPoints) {
        if (c.lat == null || c.lng == null) continue;
        const d = haversineMeters(point.lat, point.lng, c.lat, c.lng);
        if (d !== null && d < min) min = d;
    }
    if (min === Infinity) return null;
    if (min > maxDistanceM) {
        return { type: ALERT.OUT_OF_ZONE, info: { lat: point.lat, lng: point.lng, nearest_m: Math.round(min) } };
    }
    return null;
}

/**
 * Đi sai tuyến: viếng thăm customer KHÔNG thuộc danh sách điểm bán của tuyến hôm nay.
 * @param {number[]} visitedCustomerIds
 * @param {number[]} routeCustomerIds
 */
function detectWrongRoute(visitedCustomerIds, routeCustomerIds) {
    const allowed = new Set(routeCustomerIds || []);
    const wrong = (visitedCustomerIds || []).filter((id) => !allowed.has(id));
    if (!wrong.length) return null;
    return { type: ALERT.WRONG_ROUTE, info: { customers: wrong } };
}

/**
 * Chưa check-in theo lịch: tới giờ cutoff mà còn điểm chưa thăm.
 * @param {number} scheduledCount số điểm đến lịch
 * @param {number} visitedCount số điểm đã thăm
 * @param {string} now thời điểm hiện tại
 * @param {number} cutoffHour giờ mốc (vd 12)
 */
function detectNoCheckin(scheduledCount, visitedCount, now, cutoffHour) {
    if (scheduledCount <= 0) return null;
    if (moment(now).hour() < cutoffHour) return null;
    if (visitedCount >= scheduledCount) return null;
    return { type: ALERT.NO_CHECKIN, info: { scheduled: scheduledCount, visited: visitedCount } };
}

module.exports = { ALERT, detectIdle, detectOutOfZone, detectWrongRoute, detectNoCheckin };
