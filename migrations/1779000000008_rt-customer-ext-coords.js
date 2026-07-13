/**
 * DMS · Toạ độ điểm bán về rt_customer_ext (per-KH).
 *
 * Bối cảnh: toạ độ đang lưu ở res_address.lat/lng, nhưng res.address.find_or_create TÁI SỬ DỤNG
 * bản ghi (nhiều KH cùng ward_id + line1 — nhất là line1 rỗng từ import — dùng chung 1 res_address).
 * Ghi lat/lng cho 1 KH = đè toạ độ MỌI KH cùng địa chỉ. Toạ độ CỬA HÀNG ≠ toạ độ ĐỊA CHỈ hành chính
 * → chuyển về rt_customer_ext (1-1 với KH). Đọc: ưu tiên ext, fallback res_address (dữ liệu cũ).
 *
 * Thay đổi AN TOÀN: chỉ ADD cột nullable. down: bỏ các cột.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    pgm.addColumns('rt_customer_ext', {
        lat: { type: 'double precision' },
        lng: { type: 'double precision' },
        coords_accuracy_m: { type: 'double precision' },
        coords_updated_at: { type: 'timestamptz' },
        coords_updated_by: { type: 'integer', references: 'account', onDelete: 'SET NULL' },
        coords_source: { type: 'varchar(50)' },
        coords_client_uuid: { type: 'varchar(255)' },
    });
};

exports.down = (pgm) => {
    pgm.dropColumns('rt_customer_ext', ['lat', 'lng', 'coords_accuracy_m', 'coords_updated_at', 'coords_updated_by', 'coords_source', 'coords_client_uuid']);
};
