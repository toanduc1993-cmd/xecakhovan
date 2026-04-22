/**
 * Promote wh_inventory.meta->>'original_inv' to a first-class column.
 *
 * Rationale (from database.md rules): fields that participate in JOIN/filter regularly
 * must be columns, not JSONB keys. `original_inv_id` is queried on every owner-transfer
 * idempotency check and on retry-queue replay.
 *
 * Relationship: type=24 SHIP → type=14 RECEIVE. The RECEIVE counterpart stores the
 * source SHIP's id here. Expected 1:1 but live data has a few 1:N duplicates
 * (original_inv = 2619, 3745, 3917, 3921, 3925 — each với 2-3 RECEIVE type=14).
 * Vì vậy chỉ tạo INDEX thường, chưa enforce UNIQUE — sẽ siết UNIQUE trong migration
 * sau khi data team dọn duplicate.
 *
 * Backfill: copies `meta->>'original_inv'` into the new column for existing rows. Meta
 * is kept for audit trail — do not drop the key.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    pgm.sql(`ALTER TABLE wh_inventory ALTER COLUMN meta TYPE jsonb USING meta::jsonb`);
    pgm.addColumn('wh_inventory', {
        original_inv_id: {
            type: 'integer',
            notNull: false,
            comment: 'For type=14 RECEIVE counterparts of type=24 SHIP owner-transfers: the source SHIP id.',
        },
    });
    pgm.sql(`UPDATE wh_inventory
        SET original_inv_id = NULLIF(meta->>'original_inv', '')::integer
        WHERE meta ? 'original_inv' AND original_inv_id IS NULL`);
    pgm.createIndex('wh_inventory', 'original_inv_id', {
        name: 'idx_wh_inventory_original_inv_id',
        where: 'original_inv_id IS NOT NULL',
        ifNotExists: true,
    });
};

exports.down = (pgm) => {
    pgm.dropIndex('wh_inventory', null, { name: 'idx_wh_inventory_original_inv_id', ifExists: true });
    pgm.dropColumn('wh_inventory', 'original_inv_id', { ifExists: true });
    pgm.sql(`ALTER TABLE wh_inventory ALTER COLUMN meta TYPE json USING meta::json`);
};
