/**
 * Composite partial index for FIFO allocator hot path.
 *
 * Query pattern from InventoryAllocator.fetchCandidates:
 *   SELECT ... FROM wh_inventory_line
 *   WHERE owner = $1 AND product = $2 AND location = $3
 *     AND qty_instock >= 0.00001
 *     AND receive_date <= $4
 *   ORDER BY expired_date, receive_date ASC
 *
 * Without this, hot ship paths do a seq scan on large line tables. The partial
 * predicate keeps the index small (only lines with stock) and the ORDER BY keys
 * trail the equality predicates so the planner can do an index-only scan.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    pgm.createIndex('wh_inventory_line',
        ['owner', 'product', 'location', 'expired_date', 'receive_date'],
        {
            name: 'idx_wh_invl_fifo_hot',
            where: 'qty_instock > 0',
            ifNotExists: true,
        }
    );
};

exports.down = (pgm) => {
    pgm.dropIndex('wh_inventory_line', null, { name: 'idx_wh_invl_fifo_hot', ifExists: true });
};
