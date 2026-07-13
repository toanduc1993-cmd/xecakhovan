/**
 * Toạ độ điểm bán cho web admin (thêm lẻ + import) — TÁI DÙNG đúng cơ chế
 * bt.saleman._resolve_customer_coords (App F4): ưu tiên lat/lng gửi lên (bỏ 0,0 rác),
 * fallback geocode Goong qua setting `goong.api_key` (server-side, transport GeocodingService).
 * Lỗi / thiếu key / thiếu địa chỉ → { lat: null, lng: null } — KHÔNG chặn luồng gọi.
 */

// Goong tính quota theo request → import hàng loạt phải giãn nhịp giữa các lần gọi.
const GEOCODE_THROTTLE_MS = 200;

function sleep(ms) {
    return new Promise((resolve) => { setTimeout(resolve, ms); });
}

/**
 * @param {object} db db có getModel('res.setting')
 * @param {{lat?, lng?, address_raw?}} arg
 * @param {{log?, geocoder?: (apiKey) => {geocode(text)}}} opts geocoder để test inject
 * @returns {{lat: number|null, lng: number|null, geocoded: boolean}} geocoded=true nếu ĐÃ gọi API
 *          (kể cả gọi lỗi) — nơi gọi dựa vào cờ này để throttle đúng số request thật.
 */
async function resolveCoords(db, arg, opts = {}) {
    arg = arg || {};
    const lat = Number(arg.lat), lng = Number(arg.lng);
    if (Number.isFinite(lat) && Number.isFinite(lng) && lat !== 0 && lng !== 0) {
        return { lat, lng, geocoded: false };
    }
    const text = String(arg.address_raw || '').trim();
    if (!text) return { lat: null, lng: null, geocoded: false };
    let geocoded = false;
    try {
        const Setting = db.getModel('res.setting');
        const apiKey = await Setting.readStr('goong.api_key');
        if (!apiKey) return { lat: null, lng: null, geocoded: false };
        const GeocodingService = require('../../transport/lib/geocoding');
        const geo = opts.geocoder ? opts.geocoder(apiKey) : new GeocodingService(apiKey);
        geocoded = true;
        const coords = await geo.geocode(text);
        if (coords && coords.lat != null && coords.lng != null) {
            return { lat: Number(coords.lat), lng: Number(coords.lng), geocoded };
        }
    } catch (e) {
        if (opts.log) opts.log.warn({ err: e.message }, 'route geocode fail');
    }
    return { lat: null, lng: null, geocoded };
}

module.exports = { resolveCoords, sleep, GEOCODE_THROTTLE_MS };
