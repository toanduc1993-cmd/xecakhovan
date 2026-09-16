/**
 * Loyalty — tách điểm tiêu dùng và điểm xét hạng.
 *
 * Thêm cột `kind` trên loyalty_point_type để phân loại:
 *   - 'spend' (default): điểm tiêu dùng — đổi quà, trừ vào đơn.
 *   - 'rank':            điểm xét hạng — chỉ dùng xếp hạng, KHÔNG tiêu được.
 *
 * DEFAULT 'spend' phủ đúng toàn bộ dữ liệu hiện có (mọi loại điểm đang chạy đều là
 * điểm tiêu dùng) nên KHÔNG cần backfill. PG11+ làm ADD COLUMN ... DEFAULT bằng
 * metadata, không rewrite bảng.
 *
 * Kiểu varchar(10) phải khớp CHÍNH XÁC datatype khai trong models/loyalty.point.type.js
 * — sync() so character_maximum_length rồi phát ALTER COLUMN TYPE khi lệch.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    pgm.addColumn('loyalty_point_type', {
        kind: {
            type: 'varchar(10)',
            notNull: true,
            default: 'spend',
        },
    });
};

exports.down = (pgm) => {
    pgm.dropColumn('loyalty_point_type', 'kind');
};
