/**
 * E-BE-2 · T-BE-2.2 — rt_visit (lượt viếng thăm) + rt_visit_step (7 bước, payload jsonb).
 * Khớp models/rt.visit.js, rt.visit.step.js. client_uuid unique (idempotency).
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    const now = pgm.func('now()');

    pgm.createTable('rt_visit', {
        id: 'id',
        client_uuid: { type: 'varchar(250)', notNull: true, unique: true },
        saleman: { type: 'integer', notNull: true, references: 'account' },
        customer: { type: 'integer', notNull: true, references: 'wh_customer' },
        route_line: { type: 'integer', references: 'rt_route_line', onDelete: 'SET NULL' },
        status: { type: 'integer', notNull: true, default: 0 },
        is_offroute: { type: 'boolean', notNull: true, default: false },
        checkin_lat: { type: 'double precision' },
        checkin_lng: { type: 'double precision' },
        checkin_at: { type: 'timestamptz' },
        checkin_distance_m: { type: 'double precision' },
        checkin_photo: { type: 'varchar(250)' },
        checkout_lat: { type: 'double precision' },
        checkout_lng: { type: 'double precision' },
        checkout_at: { type: 'timestamptz' },
        duration_minutes: { type: 'integer' },
        meta: { type: 'jsonb' },
        created_at: { type: 'timestamptz', notNull: true, default: now },
        updated_at: { type: 'timestamptz', notNull: true, default: now },
    });
    pgm.createIndex('rt_visit', ['saleman', 'checkin_at']);
    pgm.createIndex('rt_visit', 'customer');

    pgm.createTable('rt_visit_step', {
        id: 'id',
        visit: { type: 'integer', notNull: true, references: 'rt_visit', onDelete: 'CASCADE' },
        step: { type: 'varchar(50)', notNull: true },
        payload: { type: 'jsonb' },
        photos: { type: 'jsonb' },
        created_at: { type: 'timestamptz', notNull: true, default: now },
        updated_at: { type: 'timestamptz', notNull: true, default: now },
    });
    pgm.createIndex('rt_visit_step', 'visit');
};

exports.down = (pgm) => {
    pgm.dropTable('rt_visit_step');
    pgm.dropTable('rt_visit');
};
