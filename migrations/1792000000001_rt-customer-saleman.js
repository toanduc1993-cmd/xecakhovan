/**
 * C1 (đợt 2 yêu cầu KH — DMS) — "Điểm bán theo Sale":
 *  1) rt_customer_saleman: GÁN TRỰC TIẾP điểm bán ↔ sale (source 'manual' = gán tay/import,
 *     'created' = sale tự tạo KH). Unique (customer, saleman). Xoá KH → xoá dòng gán.
 *     Khớp models/rt.customer.saleman.js. KHÔNG seed ở migration — chạy
 *     rt.customer.saleman.seed_from_created (dry-run → --apply) sau khi deploy.
 *  2) rt_tombstone.saleman: tombstone KH gỡ khỏi phạm vi 1 sale (model 'wh.customer') lọc theo sale
 *     (cột route cũ chỉ phục vụ dòng tuyến).
 * ifNotExists: một số môi trường tạo schema bằng model sync().
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    const now = pgm.func('now()');
    pgm.createTable('rt_customer_saleman', {
        id: 'id',
        customer: { type: 'integer', notNull: true, references: 'wh_customer', onDelete: 'CASCADE' },
        saleman: { type: 'integer', notNull: true, references: 'account' },
        assigned_by: { type: 'integer', references: 'account' },
        assigned_at: { type: 'timestamptz' },
        source: { type: 'varchar(50)', notNull: true, default: 'manual' },
        created_at: { type: 'timestamptz', notNull: true, default: now },
        updated_at: { type: 'timestamptz', notNull: true, default: now },
    }, { ifNotExists: true });
    pgm.createIndex('rt_customer_saleman', ['customer', 'saleman'], { unique: true, name: 'rt_customer_saleman_customer_saleman_key', ifNotExists: true });
    pgm.createIndex('rt_customer_saleman', ['saleman'], { name: 'rt_customer_saleman_saleman_idx', ifNotExists: true });
    pgm.addColumns('rt_tombstone', { saleman: { type: 'integer' } }, { ifNotExists: true });
};

exports.down = (pgm) => {
    pgm.dropColumns('rt_tombstone', ['saleman'], { ifExists: true });
    pgm.dropTable('rt_customer_saleman', { ifExists: true });
};
