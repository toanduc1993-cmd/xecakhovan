/**
 * Pilot DMS — Toạ độ điểm bán ở cấp khách hàng (F4: tạo KH mới từ App đi tuyến).
 * KH tạo từ App có địa chỉ thô (address_raw, không cấu trúc) nên không gắn được res_address.
 * Lưu lat/lng trực tiếp trên wh_customer; check-in (bt.saleman._checkin_distance) đã có
 * fallback đọc c.lat/c.lng để tính khoảng cách.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    pgm.addColumn('wh_customer', {
        lat: { type: 'double precision' },
        lng: { type: 'double precision' },
    });
};

exports.down = (pgm) => {
    pgm.dropColumn('wh_customer', ['lat', 'lng']);
};
