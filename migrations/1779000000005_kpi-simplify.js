/**
 * Rút gọn phần KPI Nhân viên kinh doanh (refactor KPI NVKD):
 * đánh giá chỉ còn % đạt = thực đạt / chỉ tiêu. Bỏ cơ chế điều kiện đạt,
 * công thức, xếp loại theo thang, điểm tổng theo trọng số.
 *
 * - Xoá bảng kpi_condition (điều kiện đạt).
 * - kpi_assignment: thêm `source` (nguồn thực đạt theo kỳ: manual|auto);
 *   bỏ weight/logic/eval_method/grade_scale.
 * - kpi_definition: bỏ eval_method/grade_scale (GIỮ source/object/agg/filter_scope/unit
 *   làm mặc định cách lấy số tự động — job auto là đợt sau).
 * - kpi_actual: bỏ value_detail (chỉ còn value tổng).
 *
 * down: tái dựng theo schema cũ trong migrations/1779000000001_kpi-core.js.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    pgm.dropTable('kpi_condition');

    pgm.addColumn('kpi_assignment', {
        source: { type: 'varchar(20)', notNull: true, default: 'manual' },
    });
    pgm.dropColumns('kpi_assignment', ['weight', 'logic', 'eval_method', 'grade_scale']);

    pgm.dropColumns('kpi_definition', ['eval_method', 'grade_scale']);

    pgm.dropColumn('kpi_actual', 'value_detail');
};

exports.down = (pgm) => {
    const now = pgm.func('now()');

    pgm.addColumn('kpi_actual', {
        value_detail: { type: 'jsonb' },
    });

    pgm.addColumns('kpi_definition', {
        eval_method: { type: 'varchar(20)', notNull: true, default: 'BOTH' },
        grade_scale: { type: 'jsonb' },
    });

    pgm.addColumns('kpi_assignment', {
        weight: { type: 'numeric(6,2)', default: 1 },
        logic: { type: 'varchar(8)', default: 'ALL' },
        eval_method: { type: 'varchar(20)' },
        grade_scale: { type: 'jsonb' },
    });
    pgm.dropColumn('kpi_assignment', 'source');

    pgm.createTable('kpi_condition', {
        id: 'id',
        assignment: { type: 'integer', notNull: true, references: 'kpi_assignment', onDelete: 'CASCADE' },
        label: { type: 'varchar(250)' },
        cond_type: { type: 'varchar(20)', default: 'compare' },
        metric: { type: 'varchar(50)' },
        operator: { type: 'varchar(10)' },
        threshold: { type: 'numeric(19,2)' },
        threshold2: { type: 'numeric(19,2)' },
        formula: { type: 'varchar(1000)' },
        created_at: { type: 'timestamptz', notNull: true, default: now },
        updated_at: { type: 'timestamptz', notNull: true, default: now },
    });
    pgm.createIndex('kpi_condition', 'assignment');
};
