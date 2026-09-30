/**
 * XECA Kho vận — bảng lõi module xeca-khovan (ADR XK-0004, SPEC mục 2).
 * Khớp models/kv.*.js. Idempotent (IF NOT EXISTS) vì setup DB mới chạy db --sync trước migration
 * (scripts/xk/setup-db.sh). PK UUID sinh ở tầng ứng dụng; index cho mọi FK + created_at.
 */
exports.shorthands = undefined;

const now = pgm => pgm.func('now()');
const ts = pgm => ({
    created_at: {type: 'timestamptz', notNull: true, default: now(pgm)},
    updated_at: {type: 'timestamptz', notNull: true, default: now(pgm)},
});

exports.up = (pgm) => {
    pgm.sql('CREATE SEQUENCE IF NOT EXISTS kv_request_code_seq');
    pgm.sql('CREATE SEQUENCE IF NOT EXISTS kv_trip_code_seq');

    pgm.createTable('kv_trip', {
        id: {type: 'uuid', primaryKey: true},
        code: {type: 'varchar(30)', notNull: true, unique: true},
        delivery_date: {type: 'date', notNull: true},
        driver: {type: 'integer', notNull: true, references: 'res_party'},
        vehicle: {type: 'integer', references: 'tp_vehicle'},
        capacity_kg: {type: 'numeric(13,3)'},
        status: {type: 'varchar(10)', notNull: true, default: 'draft'},
        note: {type: 'varchar(250)'},
        ...ts(pgm),
    }, {ifNotExists: true});

    pgm.createTable('kv_request', {
        id: {type: 'uuid', primaryKey: true},
        code: {type: 'varchar(30)', notNull: true, unique: true},
        leg: {type: 'smallint', notNull: true},
        status: {type: 'varchar(30)', notNull: true},
        version: {type: 'integer', notNull: true, default: 1},
        source_system: {type: 'varchar(50)', notNull: true},
        source_id: {type: 'varchar(50)', notNull: true},
        source_code: {type: 'varchar(50)'},
        source_inv_id: {type: 'varchar(50)'},
        source_inv_code: {type: 'varchar(50)'},
        owner: {type: 'integer', notNull: true, references: 'wh_storer'},
        pickup: {type: 'jsonb'},
        drop_point: {type: 'jsonb'},
        requested_date: {type: 'date'},
        sn_driver: {type: 'integer', references: 'res_party'},
        pickup_time: {type: 'timestamptz'},
        hn_driver: {type: 'integer', references: 'res_party'},
        hn_arrive_time: {type: 'timestamptz'},
        trip: {type: 'uuid', references: 'kv_trip', onDelete: 'SET NULL'},
        total_weight: {type: 'numeric(13,3)'},
        meta: {type: 'jsonb', default: pgm.func("'{}'::jsonb")},
        ...ts(pgm),
    }, {ifNotExists: true});
    pgm.sql(`DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'kv_request_source_uniq') THEN
            ALTER TABLE kv_request ADD CONSTRAINT kv_request_source_uniq UNIQUE (source_system, source_id);
        END IF; END $$;`);

    pgm.createTable('kv_request_line', {
        id: {type: 'uuid', primaryKey: true},
        request: {type: 'uuid', notNull: true, references: 'kv_request', onDelete: 'CASCADE'},
        source_line_id: {type: 'varchar(50)'},
        product_code: {type: 'varchar(50)', notNull: true},
        product_name: {type: 'varchar(250)', notNull: true},
        unit: {type: 'varchar(50)'},
        qty: {type: 'numeric(13,3)', notNull: true},
        weight: {type: 'numeric(13,3)'},
        lot: {type: 'varchar(50)'},
        expired_date: {type: 'date'},
        sort_order: {type: 'integer'},
        ...ts(pgm),
    }, {ifNotExists: true});

    pgm.createTable('kv_checkpoint', {
        id: {type: 'uuid', primaryKey: true},
        request: {type: 'uuid', notNull: true, references: 'kv_request', onDelete: 'CASCADE'},
        step: {type: 'smallint', notNull: true},
        action: {type: 'varchar(50)', notNull: true},
        from_status: {type: 'varchar(50)'},
        to_status: {type: 'varchar(50)'},
        actor: {type: 'varchar(50)', notNull: true},
        actor_party: {type: 'integer'},
        client_time: {type: 'timestamptz'},
        server_time: {type: 'timestamptz', notNull: true, default: now(pgm)},
        late_sync: {type: 'boolean', notNull: true, default: false},
        lat: {type: 'numeric(9,6)'},
        lng: {type: 'numeric(9,6)'},
        device: {type: 'varchar(100)'},
        photos: {type: 'jsonb'},
        notes: {type: 'text'},
        reason: {type: 'varchar(250)'},
        confirm_method: {type: 'varchar(20)'},
        confirm_by: {type: 'varchar(250)'},
        op_id: {type: 'varchar(100)', unique: true},
        meta: {type: 'jsonb'},
        ...ts(pgm),
    }, {ifNotExists: true});

    pgm.createTable('kv_checkpoint_line', {
        id: {type: 'uuid', primaryKey: true},
        checkpoint: {type: 'uuid', notNull: true, references: 'kv_checkpoint', onDelete: 'CASCADE'},
        request_line: {type: 'uuid', notNull: true, references: 'kv_request_line', onDelete: 'CASCADE'},
        qty: {type: 'numeric(13,3)', notNull: true},
        reason: {type: 'varchar(250)'},
        lot: {type: 'varchar(50)'},
        expired_date: {type: 'date'},
        mfg_date: {type: 'date'},
        ...ts(pgm),
    }, {ifNotExists: true});

    pgm.createTable('kv_outbox', {
        id: {type: 'uuid', primaryKey: true},
        event_id: {type: 'uuid', notNull: true, unique: true},
        event_type: {type: 'varchar(50)', notNull: true},
        request: {type: 'uuid', notNull: true, references: 'kv_request', onDelete: 'CASCADE'},
        seq: {type: 'integer', notNull: true},
        payload: {type: 'jsonb', notNull: true},
        status: {type: 'varchar(10)', notNull: true, default: 'pending'},
        attempts: {type: 'integer', notNull: true, default: 0},
        last_error: {type: 'text'},
        sent_at: {type: 'timestamptz'},
        ...ts(pgm),
    }, {ifNotExists: true});

    pgm.createTable('kv_inbox', {
        event_id: {type: 'uuid', primaryKey: true},
        event_type: {type: 'varchar(50)', notNull: true},
        source: {type: 'varchar(50)', notNull: true},
        request: {type: 'uuid'},
        result: {type: 'jsonb'},
        ...ts(pgm),
    }, {ifNotExists: true});

    const idx = (table, cols, opts = {}) => pgm.createIndex(table, cols, Object.assign({ifNotExists: true}, opts));
    idx('kv_trip', 'driver'); idx('kv_trip', 'vehicle'); idx('kv_trip', 'created_at'); idx('kv_trip', 'delivery_date');
    idx('kv_request', 'owner'); idx('kv_request', 'sn_driver'); idx('kv_request', 'hn_driver'); idx('kv_request', 'trip');
    idx('kv_request', 'created_at'); idx('kv_request', ['status', 'leg']);
    idx('kv_request_line', 'request'); idx('kv_request_line', 'created_at');
    idx('kv_checkpoint', ['request', 'step']); idx('kv_checkpoint', 'created_at');
    idx('kv_checkpoint_line', 'checkpoint'); idx('kv_checkpoint_line', 'request_line'); idx('kv_checkpoint_line', 'created_at');
    idx('kv_outbox', ['request', 'seq'], {unique: true}); idx('kv_outbox', 'status'); idx('kv_outbox', 'created_at');
    idx('kv_inbox', 'request'); idx('kv_inbox', 'created_at');
};

exports.down = (pgm) => {
    ['kv_inbox', 'kv_outbox', 'kv_checkpoint_line', 'kv_checkpoint', 'kv_request_line', 'kv_request', 'kv_trip']
        .forEach(t => pgm.dropTable(t, {ifExists: true}));
    pgm.sql('DROP SEQUENCE IF EXISTS kv_trip_code_seq');
    pgm.sql('DROP SEQUENCE IF EXISTS kv_request_code_seq');
};
