/**
 * Phân loại "Tính KPI / Không tính KPI" cho sản phẩm BTNet (bt_product_category.is_kpi).
 *
 * Cặp nhóm thứ 3 của Báo cáo đối soát KPI BTNet. Tri-state có chủ đích — KHÔNG notNull:
 *   NULL  = chưa phân loại  -> tiền thu vào cột "Chưa phân loại" của cặp
 *   true  = tính KPI
 *   false = KHÔNG tính KPI (đã khai báo rõ)
 * Boolean notNull default false sẽ trộn "chưa khai báo" lẫn "khai báo là không tính KPI",
 * làm cột Chưa phân loại luôn bằng 0 và mất khả năng đối soát.
 *
 * Không backfill: mọi SP hiện có ở trạng thái chưa phân loại, nghiệp vụ tự khai báo dần.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    // ifNotExists: một số môi trường tạo schema bằng model sync() thay vì migration,
    // cột có thể đã tồn tại → giữ migration chạy được ở mọi nơi.
    pgm.addColumns('bt_product_category', {
        is_kpi: { type: 'boolean' },
    }, { ifNotExists: true });
    // Báo cáo gộp tiền thu theo nhóm này trên toàn bộ bảng (556 dòng hiện tại, tăng chậm)
    // nên index chỉ phục vụ màn khai báo lọc theo nhóm.
    pgm.createIndex('bt_product_category', 'is_kpi', { ifNotExists: true });
};

exports.down = (pgm) => {
    pgm.dropIndex('bt_product_category', 'is_kpi', { ifExists: true });
    pgm.dropColumns('bt_product_category', ['is_kpi'], { ifExists: true });
};
