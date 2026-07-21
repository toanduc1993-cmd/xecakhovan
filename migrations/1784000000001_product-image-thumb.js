/**
 * Thumbnail ảnh sản phẩm (ADR-0003 mở rộng).
 *
 * MinIO KHÔNG resize on-the-fly → app tải đúng file gốc cho cả ô 88px ở danh mục.
 * Sinh sẵn bản 400×400 lúc upload để màn danh mục tải nhẹ hơn nhiều; chi tiết SP vẫn
 * dùng ảnh gốc (url) cho gallery/zoom.
 *
 * product.thumb_image: denormalize thumb của ảnh mặc định — song song với product.image
 * sẵn có, để catalog (sale.price.products SELECT product.*) lấy được mà không phải join.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    // ifNotExists: một số môi trường (vd lab) tạo schema bằng model sync() thay vì migration,
    // cột có thể đã tồn tại → giữ migration chạy được ở mọi nơi.
    pgm.addColumns('product_image', {
        thumb_url: { type: 'varchar(1000)' }, // null = chưa sinh thumb (ảnh cũ) → client fallback url
        thumb_key: { type: 'varchar(500)' },  // key trên MinIO để xoá kèm ảnh gốc
    }, { ifNotExists: true });
    pgm.addColumns('product', {
        thumb_image: { type: 'varchar(500)' },
    }, { ifNotExists: true });
};

exports.down = (pgm) => {
    pgm.dropColumns('product_image', ['thumb_url', 'thumb_key']);
    pgm.dropColumns('product', ['thumb_image']);
};
