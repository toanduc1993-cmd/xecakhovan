/**
 * E-BE-2 · T-BE-2.4 — rt_offroute (đi ngoại tuyến) + rt_customer_draft (KH mới chờ duyệt).
 * Khớp models/rt.offroute.js, rt.customer.draft.js. client_uuid unique. created_customer → wh_customer.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    const now = pgm.func('now()');

    pgm.createTable('rt_offroute', {
        id: 'id',
        client_uuid: { type: 'varchar(250)', notNull: true, unique: true },
        saleman: { type: 'integer', notNull: true, references: 'account' },
        customer: { type: 'integer', references: 'wh_customer' },
        lat: { type: 'double precision' },
        lng: { type: 'double precision' },
        reason: { type: 'varchar(1250)' },
        status: { type: 'integer', notNull: true, default: 0 },
        order_allowed: { type: 'boolean', notNull: true, default: false },
        approver: { type: 'integer', references: 'account' },
        approved_at: { type: 'timestamptz' },
        created_at: { type: 'timestamptz', notNull: true, default: now },
        updated_at: { type: 'timestamptz', notNull: true, default: now },
    });
    pgm.createIndex('rt_offroute', ['saleman', 'status']);

    pgm.createTable('rt_customer_draft', {
        id: 'id',
        client_uuid: { type: 'varchar(250)', notNull: true, unique: true },
        saleman: { type: 'integer', notNull: true, references: 'account' },
        name: { type: 'varchar(250)', notNull: true },
        contact_number: { type: 'varchar(50)' },
        address_text: { type: 'varchar(1250)' },
        lat: { type: 'double precision' },
        lng: { type: 'double precision' },
        signboard_photo: { type: 'varchar(250)' },
        license_photo: { type: 'varchar(250)' },
        license_data: { type: 'jsonb' },
        status: { type: 'integer', notNull: true, default: 0 },
        approver: { type: 'integer', references: 'account' },
        created_customer: { type: 'integer', references: 'wh_customer', onDelete: 'SET NULL' },
        created_at: { type: 'timestamptz', notNull: true, default: now },
        updated_at: { type: 'timestamptz', notNull: true, default: now },
    });
    pgm.createIndex('rt_customer_draft', ['saleman', 'status']);
};

exports.down = (pgm) => {
    pgm.dropTable('rt_customer_draft');
    pgm.dropTable('rt_offroute');
};
