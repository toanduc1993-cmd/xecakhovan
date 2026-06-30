/**
 * Module kpi — Bảng chức vụ (role) theo từng NVKD.
 *
 * Bối cảnh: KPI có 3 role — GĐKD (giám đốc kinh doanh), GSBH (giám sát bán hàng),
 * NVKD (nhân viên bán hàng). Trước đây role SUY từ loại KPI (channel_revenue=GĐKD,
 * còn lại=NVKD) — không phân biệt được GSBH (GSBH dùng chung loại KPI với NVKD).
 * → Lưu role TƯỜNG MINH theo người (1 dòng/người). Ai chưa set → suy như cũ.
 *
 * An toàn: chỉ TẠO bảng mới, không đụng dữ liệu hiện có.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    const now = pgm.func('now()');
    pgm.createTable('kpi_saleman_role', {
        id: 'id',
        saleman: { type: 'integer', notNull: true, references: 'account', unique: true },
        role: { type: 'varchar(10)', notNull: true }, // GDKD | GSBH | NVKD
        created_at: { type: 'timestamptz', notNull: true, default: now },
        updated_at: { type: 'timestamptz', notNull: true, default: now },
    });
};

exports.down = (pgm) => {
    pgm.dropTable('kpi_saleman_role');
};
