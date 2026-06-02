/**
 * R-BE-2 (Pilot) — Tuyến viếng thăm theo CVKD/ngày, nạp bởi F5 từ DMS (dms_visit_group).
 * day_of_week: 2..8 (T2..CN, theo DMS visit_day). Nguồn cho bt.saleman/today_route + routes.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    const now = pgm.func('now()');
    pgm.createTable('bt_saleman_route', {
        id: 'id',
        saleman_id: { type: 'integer', notNull: true, references: 'account' },
        customer_id: { type: 'integer', notNull: true, references: 'wh_customer' },
        day_of_week: { type: 'integer', notNull: true },
        sequence: { type: 'integer', notNull: true, default: 0 },
        external_id: { type: 'varchar(100)' },
        created_at: { type: 'timestamptz', notNull: true, default: now },
        updated_at: { type: 'timestamptz', notNull: true, default: now },
    });
    pgm.createIndex('bt_saleman_route', ['saleman_id', 'day_of_week', 'sequence']);
    pgm.createIndex('bt_saleman_route', 'customer_id');
    // chống trùng khi import lại (idempotent F5 theo saleman+customer+ngày)
    pgm.addConstraint('bt_saleman_route', 'bt_saleman_route_uniq', { unique: ['saleman_id', 'customer_id', 'day_of_week'] });
};

exports.down = (pgm) => {
    pgm.dropTable('bt_saleman_route');
};
