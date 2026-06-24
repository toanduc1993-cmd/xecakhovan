/**
 * Module kpi · Bước 2 (§9 docs/kpi-module-design.md) — 4 bảng lõi KPI:
 * kpi_definition (danh mục loại KPI), kpi_assignment (gán KPI cho NVKD theo kỳ),
 * kpi_condition (điều kiện đạt, CASCADE theo assignment), kpi_actual (thực đạt,
 * 1-1 với assignment). FK saleman/entered_by → account (model 'user', như
 * rt_route_assignment). Khớp schema §3 thiết kế.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    const now = pgm.func('now()');

    pgm.createTable('kpi_definition', {
        id: 'id',
        kind: { type: 'varchar(30)', notNull: true, default: 'SALESMAN' },
        code: { type: 'varchar(50)', notNull: true, unique: true },
        name: { type: 'varchar(250)', notNull: true },
        kpi_group: { type: 'varchar(50)' },
        object: { type: 'varchar(50)' },
        agg: { type: 'varchar(20)' },
        filter_scope: { type: 'varchar(100)' },
        unit: { type: 'varchar(50)' },
        source: { type: 'varchar(20)', notNull: true, default: 'manual' },
        eval_method: { type: 'varchar(20)', notNull: true, default: 'BOTH' },
        grade_scale: { type: 'jsonb' },
        active: { type: 'boolean', notNull: true, default: true },
        meta: { type: 'jsonb' },
        created_at: { type: 'timestamptz', notNull: true, default: now },
        updated_at: { type: 'timestamptz', notNull: true, default: now },
    });

    pgm.createTable('kpi_assignment', {
        id: 'id',
        saleman: { type: 'integer', notNull: true, references: 'account' },
        kpi: { type: 'integer', notNull: true, references: 'kpi_definition' },
        period: { type: 'varchar(20)', notNull: true },
        target: { type: 'numeric(19,2)', notNull: true },
        weight: { type: 'numeric(6,2)', default: 1 },
        logic: { type: 'varchar(8)', default: 'ALL' },
        eval_method: { type: 'varchar(20)' },
        grade_scale: { type: 'jsonb' },
        note: { type: 'varchar(1250)' },
        meta: { type: 'jsonb' },
        created_at: { type: 'timestamptz', notNull: true, default: now },
        updated_at: { type: 'timestamptz', notNull: true, default: now },
    });
    pgm.addConstraint('kpi_assignment', 'uq_kpi_assignment_saleman_kpi_period', {
        unique: ['saleman', 'kpi', 'period'],
    });
    pgm.createIndex('kpi_assignment', ['saleman', 'period'], { name: 'idx_kpi_assignment_saleman_period' });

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

    pgm.createTable('kpi_actual', {
        id: 'id',
        assignment: { type: 'integer', notNull: true, references: 'kpi_assignment', onDelete: 'CASCADE', unique: true },
        value: { type: 'numeric(19,2)' },
        value_detail: { type: 'jsonb' },
        source_type: { type: 'varchar(20)', default: 'manual' },
        computed_at: { type: 'timestamptz' },
        entered_by: { type: 'integer', references: 'account' },
        locked: { type: 'boolean', notNull: true, default: false },
        note: { type: 'varchar(1250)' },
        meta: { type: 'jsonb' },
        created_at: { type: 'timestamptz', notNull: true, default: now },
        updated_at: { type: 'timestamptz', notNull: true, default: now },
    });
};

exports.down = (pgm) => {
    pgm.dropTable('kpi_actual');
    pgm.dropTable('kpi_condition');
    pgm.dropTable('kpi_assignment');
    pgm.dropTable('kpi_definition');
};
