/**
 * Tiện ích toạ độ cho geofence bàn giao (URD b8, b11 — bán kính 500 m).
 */
const EARTH_RADIUS_M = 6371000;

function toRad(deg){
    return deg * Math.PI / 180;
}

/** Khoảng cách haversine (mét) giữa 2 điểm {lat, lng}. */
function distanceMeters(a, b){
    const dLat = toRad(b.lat - a.lat);
    const dLng = toRad(b.lng - a.lng);
    const h = Math.sin(dLat / 2) ** 2 +
        Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(h));
}

/** Đọc "lat,lng" từ res.setting. Trả null nếu thiếu/sai định dạng. */
function parsePoint(text){
    if (!text || typeof text !== 'string') return null;
    const parts = text.split(',').map(s => parseFloat(s.trim()));
    if (parts.length !== 2 || parts.some(n => !Number.isFinite(n))) return null;
    return {lat: parts[0], lng: parts[1]};
}

module.exports = {distanceMeters, parsePoint};
