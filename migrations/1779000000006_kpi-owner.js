/**
 * Module kpi — Thêm chiều "Chủ hàng" (owner) vào bản gán KPI.
 *
 * Bối cảnh: 1 NVKD có thể thuộc nhiều chủ hàng (wh_storer_user). Quản lý muốn gán
 * chỉ tiêu RIÊNG theo từng chủ hàng và xem/lọc KPI theo chủ hàng. Thực đạt sẽ lọc
 * theo sale_order.owner / vw_bt_collection_detail.owner = chủ hàng của bản gán.
 *
 * Thay đổi (AN TOÀN với dữ liệu cũ — chỉ ADD cột nullable + đổi unique index):
 * - kpi_assignment: thêm `owner` (NULL = "Tất cả chủ hàng" / không phân biệt).
 *   Mọi bản gán hiện có owner = NULL → giữ nguyên hành vi gộp như trước.
 * - Đổi ràng buộc trùng: bỏ UNIQUE(saleman,kpi,period), thay bằng UNIQUE index trên
 *   (saleman, kpi, period, COALESCE(owner,0)). COALESCE để NULL coi như nhóm 0 →
 *   các bản gán cũ (owner NULL) vẫn giữ đúng tính duy nhất (saleman,kpi,period) như cũ;
 *   bản gán mới có thể tách target theo từng chủ hàng trong cùng kỳ.
 *
 * down: tái lập UNIQUE constraint cũ + bỏ cột owner.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    pgm.addColumn('kpi_assignment', {
        owner: { type: 'integer', references: 'wh_storer', onDelete: 'SET NULL' },
    });
    pgm.dropConstraint('kpi_assignment', 'uq_kpi_assignment_saleman_kpi_period');
    pgm.sql(
        'CREATE UNIQUE INDEX uq_kpi_assignment_saleman_kpi_period_owner '
        + 'ON kpi_assignment (saleman, kpi, period, COALESCE(owner, 0))',
    );
    pgm.createIndex('kpi_assignment', 'owner', { name: 'idx_kpi_assignment_owner' });
};

exports.down = (pgm) => {
    pgm.dropIndex('kpi_assignment', 'owner', { name: 'idx_kpi_assignment_owner' });
    pgm.sql('DROP INDEX IF EXISTS uq_kpi_assignment_saleman_kpi_period_owner');
    pgm.addConstraint('kpi_assignment', 'uq_kpi_assignment_saleman_kpi_period', {
        unique: ['saleman', 'kpi', 'period'],
    });
    pgm.dropColumn('kpi_assignment', 'owner');
};
