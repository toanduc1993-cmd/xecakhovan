/**
 * Hình học toạ độ — haversine khoảng cách (mét). Logic thuần để kiểm bán kính check-in server-side.
 */
const R = 6371000; // bán kính Trái Đất (m)

function toRad(deg) {
    return (deg * Math.PI) / 180;
}

/**
 * Khoảng cách haversine giữa 2 toạ độ (mét), làm tròn. Trả null nếu thiếu toạ độ.
 */
function haversineMeters(lat1, lng1, lat2, lng2) {
    for (const v of [lat1, lng1, lat2, lng2]) {
        if (v === null || v === undefined || Number.isNaN(Number(v))) return null;
    }
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return Math.round(R * c);
}

/**
 * Trong bán kính cho phép? distance_m <= radius_m. distance null → coi như ngoài.
 */
function isWithinRadius(distanceM, radiusM) {
    if (distanceM === null || distanceM === undefined) return false;
    return distanceM <= radiusM;
}

/**
 * Tổng quãng đường (mét) qua chuỗi điểm GPS theo thứ tự — cộng haversine giữa các điểm liên tiếp.
 * @param {Array<{lat:number,lng:number}>} points đã sắp theo thời gian
 */
function pathDistanceMeters(points) {
    if (!Array.isArray(points) || points.length < 2) return 0;
    let total = 0;
    for (let i = 1; i < points.length; i++) {
        const d = haversineMeters(points[i - 1].lat, points[i - 1].lng, points[i].lat, points[i].lng);
        if (d) total += d;
    }
    return total;
}

module.exports = { haversineMeters, isWithinRadius, pathDistanceMeters };
