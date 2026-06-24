/**
 * E-BE-8B (Q2) — Ca làm việc chuẩn theo phòng ban/chức danh để tính Trễ/Sớm.
 * department = khoá map (null → ca mặc định fallback khi NV chưa map).
 * Dùng start_time/end_time (tránh từ khoá SQL 'end').
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    const now = pgm.func('now()');
    pgm.createTable('rt_shift', {
        id: 'id',
        department: { type: 'varchar(100)' },
        name: { type: 'varchar(250)', notNull: true },
        start_time: { type: 'varchar(5)', notNull: true, default: '08:00' },
        end_time: { type: 'varchar(5)', notNull: true, default: '17:00' },
        workday_minutes: { type: 'integer', notNull: true, default: 480 },
        is_default: { type: 'boolean', notNull: true, default: false },
        active: { type: 'boolean', notNull: true, default: true },
        created_at: { type: 'timestamptz', notNull: true, default: now },
        updated_at: { type: 'timestamptz', notNull: true, default: now },
    });
    pgm.createIndex('rt_shift', 'department');
    pgm.sql(`INSERT INTO rt_shift (name, start_time, end_time, workday_minutes, is_default, active, created_at, updated_at)
             VALUES ('Ca hành chính', '08:00', '17:00', 480, true, true, now(), now())`);
};

exports.down = (pgm) => {
    pgm.dropTable('rt_shift');
};
