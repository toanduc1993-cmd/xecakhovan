/**
 * E-BE-2 · T-BE-2.1 — Bảng lõi tuyến viếng thăm: rt_route, rt_route_line, rt_route_assignment.
 * Khớp schema models/rt.route*.js. FK: line/assignment → rt_route (CASCADE),
 * line.customer → wh_customer, assignment.saleman → account (model 'user').
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    const now = pgm.func('now()');

    pgm.createTable('rt_route', {
        id: 'id',
        code: { type: 'varchar(50)', notNull: true, unique: true },
        name: { type: 'varchar(250)', notNull: true },
        area: { type: 'varchar(250)' },
        active: { type: 'boolean', notNull: true, default: true },
        meta: { type: 'jsonb' },
        created_at: { type: 'timestamptz', notNull: true, default: now },
        updated_at: { type: 'timestamptz', notNull: true, default: now },
    });

    pgm.createTable('rt_route_line', {
        id: 'id',
        route: { type: 'integer', notNull: true, references: 'rt_route', onDelete: 'CASCADE' },
        customer: { type: 'integer', notNull: true, references: 'wh_customer' },
        freq: { type: 'varchar(50)' },
        weekdays: { type: 'jsonb' },
        sequence: { type: 'integer' },
        active: { type: 'boolean', notNull: true, default: true },
        created_at: { type: 'timestamptz', notNull: true, default: now },
        updated_at: { type: 'timestamptz', notNull: true, default: now },
    });
    pgm.createIndex('rt_route_line', 'route');
    pgm.createIndex('rt_route_line', ['route', 'customer'], { name: 'idx_rt_route_line_route_customer' });

    pgm.createTable('rt_route_assignment', {
        id: 'id',
        route: { type: 'integer', notNull: true, references: 'rt_route', onDelete: 'CASCADE' },
        saleman: { type: 'integer', notNull: true, references: 'account' },
        shift: { type: 'varchar(50)' },
        from_date: { type: 'date' },
        to_date: { type: 'date' },
        created_at: { type: 'timestamptz', notNull: true, default: now },
        updated_at: { type: 'timestamptz', notNull: true, default: now },
    });
    pgm.createIndex('rt_route_assignment', 'saleman');
    pgm.createIndex('rt_route_assignment', 'route');
};

exports.down = (pgm) => {
    pgm.dropTable('rt_route_assignment');
    pgm.dropTable('rt_route_line');
    pgm.dropTable('rt_route');
};
