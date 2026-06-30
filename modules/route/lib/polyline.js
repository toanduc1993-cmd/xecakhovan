/**
 * Giải mã encoded polyline (thuật toán Google/Goong, precision 5) → mảng [lng, lat].
 * Trả [lng, lat] (KHÔNG phải [lat, lng]) để khớp goong-js/GeoJSON (kinh độ trước).
 * Thuần JS, không phụ thuộc — tránh thêm dependency cho 1 hàm ~20 dòng.
 * @param {string} str chuỗi encoded polyline (vd overview_polyline.points của Goong Directions)
 * @param {number} [precision=5] số chữ số thập phân (Goong/Google = 5)
 * @returns {number[][]} [[lng,lat], ...]
 */
function decodePolyline(str, precision = 5) {
    if (!str || typeof str !== 'string') return [];
    const factor = Math.pow(10, precision);
    const coords = [];
    let index = 0;
    let lat = 0;
    let lng = 0;
    while (index < str.length) {
        let result = 0;
        let shift = 0;
        let b;
        do {
            b = str.charCodeAt(index++) - 63;
            result |= (b & 0x1f) << shift;
            shift += 5;
        } while (b >= 0x20);
        lat += (result & 1) ? ~(result >> 1) : (result >> 1);

        result = 0;
        shift = 0;
        do {
            b = str.charCodeAt(index++) - 63;
            result |= (b & 0x1f) << shift;
            shift += 5;
        } while (b >= 0x20);
        lng += (result & 1) ? ~(result >> 1) : (result >> 1);

        coords.push([lng / factor, lat / factor]); // [lng, lat]
    }
    return coords;
}

module.exports = { decodePolyline };
