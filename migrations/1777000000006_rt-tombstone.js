/**
 * E-BE-3 — rt_tombstone: nhật ký xoá phục vụ sync_delta.deleted (Contract §1.2).
 * Khớp models/rt.tombstone.js. Index (model, at) để truy vấn delta theo con trỏ thời gian.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    const now = pgm.func('now()');
    pgm.createTable('rt_tombstone', {
        id: 'id',
        model: { type: 'varchar(50)', notNull: true },
        ref_id: { type: 'integer', notNull: true },
        route: { type: 'integer' },
        at: { type: 'timestamptz' },
        created_at: { type: 'timestamptz', notNull: true, default: now },
        updated_at: { type: 'timestamptz', notNull: true, default: now },
    });
    pgm.createIndex('rt_tombstone', ['model', 'at']);
    pgm.createIndex('rt_tombstone', 'route');
};

exports.down = (pgm) => {
    pgm.dropTable('rt_tombstone');
};
