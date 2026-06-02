/**
 * R-BE-1 (Pilot) — Bảng check-in GPS theo spec lãnh đạo (btnet-saleman-tech-spec-v1).
 * Nguồn dữ liệu cho K5 (vnpost_xa), ASM report, và migration. Idempotent qua client_uuid.
 * FK saleman_id → account (model 'user'); customer_id → wh_customer.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    const now = pgm.func('now()');
    pgm.createTable('bt_saleman_checkin', {
        id: 'id',
        saleman_id: { type: 'integer', notNull: true, references: 'account' },
        customer_id: { type: 'integer', notNull: true, references: 'wh_customer' },
        lat: { type: 'numeric(10,7)', notNull: true },
        lng: { type: 'numeric(10,7)', notNull: true },
        accuracy_m: { type: 'numeric(8,2)' },
        distance_m: { type: 'double precision' },
        checkin_type: { type: 'varchar(20)', notNull: true, default: 'customer' },
        note: { type: 'text' },
        client_uuid: { type: 'varchar(250)', unique: true },
        checkin_at: { type: 'timestamptz', notNull: true, default: now },
        synced_at: { type: 'timestamptz', notNull: true, default: now },
        created_at: { type: 'timestamptz', notNull: true, default: now },
        updated_at: { type: 'timestamptz', notNull: true, default: now },
    });
    pgm.createIndex('bt_saleman_checkin', ['saleman_id', 'checkin_at']);
    pgm.createIndex('bt_saleman_checkin', ['checkin_type', 'checkin_at']);
    pgm.createIndex('bt_saleman_checkin', 'customer_id');
};

exports.down = (pgm) => {
    pgm.dropTable('bt_saleman_checkin');
};
