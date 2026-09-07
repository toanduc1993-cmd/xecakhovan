/**
 * C3 (đợt 2 DMS) — Tồn kho điểm bán VNPOST đồng bộ từ btcom26:
 *  1) rt_vnpost_stock: 1 dòng / (external_code, sku) — dữ liệu btcom26 nguyên bản (KHÔNG nối SKU DMS).
 *     qty NUMERIC(13,3) cho phép ÂM; has_shortage cấp điểm; synced_at (giờ DMS ghi) + as_of (giờ btcom26).
 *     Unique (external_code, sku) — khoá ON CONFLICT cho upsert idempotent. Index external_code, synced_at.
 *  2) rt_vnpost_stock_sync_log: 1 dòng / lần chạy (mode, status, số điểm/dòng/trang, as_of, lỗi…).
 *  3) rt_tombstone.ref_key (varchar): mã điểm VNPOST của dòng tồn bị xoá — lọc tombstone theo phạm vi sale.
 * Khớp models/rt.vnpost.stock.js + rt.vnpost.stock.sync.log.js. ifNotExists: lab tạo bằng model sync().
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    const now = pgm.func('now()');
    pgm.createTable('rt_vnpost_stock', {
        id: 'id',
        external_code: { type: 'varchar(50)', notNull: true },
        sku: { type: 'varchar(50)', notNull: true },
        outlet_name: { type: 'varchar(250)' },
        outlet_type: { type: 'varchar(50)' },
        outlet_status: { type: 'varchar(50)' },
        name: { type: 'varchar(250)' },
        unit: { type: 'varchar(50)' },
        unit_box: { type: 'varchar(50)' },
        items_per_box: { type: 'integer' },
        qty: { type: 'numeric(13,3)', notNull: true, default: 0 },
        has_shortage: { type: 'boolean', notNull: true, default: false },
        barcode: { type: 'varchar(50)' },
        category_l1: { type: 'varchar(250)' },
        category_l2: { type: 'varchar(250)' },
        category_l3: { type: 'varchar(250)' },
        last_changed_at: { type: 'timestamptz' },
        synced_at: { type: 'timestamptz', notNull: true },
        as_of: { type: 'timestamptz' },
        created_at: { type: 'timestamptz', notNull: true, default: now },
        updated_at: { type: 'timestamptz', notNull: true, default: now },
    }, { ifNotExists: true });
    pgm.createIndex('rt_vnpost_stock', ['external_code', 'sku'], { unique: true, name: 'rt_vnpost_stock_external_code_sku_key', ifNotExists: true });
    pgm.createIndex('rt_vnpost_stock', ['external_code'], { name: 'rt_vnpost_stock_external_code_idx', ifNotExists: true });
    pgm.createIndex('rt_vnpost_stock', ['synced_at'], { name: 'rt_vnpost_stock_synced_at_idx', ifNotExists: true });

    pgm.createTable('rt_vnpost_stock_sync_log', {
        id: 'id',
        mode: { type: 'varchar(50)', notNull: true },
        status: { type: 'varchar(50)', notNull: true },
        started_at: { type: 'timestamptz', notNull: true },
        finished_at: { type: 'timestamptz' },
        duration_ms: { type: 'integer' },
        outlets: { type: 'integer' },
        outlets_returned: { type: 'integer' },
        rows: { type: 'integer' },
        pages: { type: 'integer' },
        deleted: { type: 'integer' },
        as_of: { type: 'timestamptz' },
        updated_since: { type: 'varchar(250)' },
        data_as_of: { type: 'timestamptz' },
        message: { type: 'varchar(1250)' },
        errors: { type: 'jsonb' },
        triggered_by: { type: 'varchar(50)' },
        created_at: { type: 'timestamptz', notNull: true, default: now },
        updated_at: { type: 'timestamptz', notNull: true, default: now },
    }, { ifNotExists: true });
    pgm.createIndex('rt_vnpost_stock_sync_log', ['started_at'], { name: 'rt_vnpost_stock_sync_log_started_at_idx', ifNotExists: true });
    // 3) rt_tombstone.ref_key — mã điểm VNPOST của dòng tồn bị xoá (sync_delta lọc theo phạm vi sale).
    pgm.addColumns('rt_tombstone', { ref_key: { type: 'varchar(50)' } }, { ifNotExists: true });
    pgm.createIndex('rt_tombstone', ['model', 'ref_key'], { name: 'rt_tombstone_model_ref_key_idx', ifNotExists: true });
};

exports.down = (pgm) => {
    pgm.dropIndex('rt_tombstone', ['model', 'ref_key'], { name: 'rt_tombstone_model_ref_key_idx', ifExists: true });
    pgm.dropColumns('rt_tombstone', ['ref_key'], { ifExists: true });
    pgm.dropTable('rt_vnpost_stock_sync_log', { ifExists: true });
    pgm.dropTable('rt_vnpost_stock', { ifExists: true });
};
