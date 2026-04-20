/**
 * Migration: populate `remaining` column for existing award transactions.
 *
 * Usage:
 *   node modules/loyalty/scripts/migrate_remaining.js
 *
 * Requires DATABASE_URL env var.
 *
 * Logic:
 *   1. Award TXs (points > 0) that already have an expiry_deduct → remaining = 0
 *   2. All other award TXs → remaining = points (best-effort)
 *   3. Deduct TXs (points < 0) → remaining = null
 */

const { Pool } = require('pg');

const TABLE = 'loyalty_point_transaction';

async function migrate() {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });

    try {
        console.log('Step 1: Setting remaining = 0 for fully expired award TXs...');
        const r1 = await pool.query(`
            UPDATE ${TABLE} t
               SET remaining = 0
             WHERE t.points > 0
               AND t.remaining IS NULL
               AND EXISTS (
                 SELECT 1 FROM ${TABLE} d
                  WHERE d.event_ref = 'expiry:' || t.id::text
                    AND d.reason = 'expiry_deduct'
               )
        `);
        console.log(`  → ${r1.rowCount} rows updated`);

        console.log('Step 2: Setting remaining = points for other award TXs (best-effort)...');
        const r2 = await pool.query(`
            UPDATE ${TABLE}
               SET remaining = points
             WHERE points > 0
               AND remaining IS NULL
        `);
        console.log(`  → ${r2.rowCount} rows updated`);

        console.log('Step 3: Setting remaining = null for deduct TXs...');
        const r3 = await pool.query(`
            UPDATE ${TABLE}
               SET remaining = NULL
             WHERE points < 0
               AND remaining IS NOT NULL
        `);
        console.log(`  → ${r3.rowCount} rows updated`);

        console.log('Done!');
    } finally {
        await pool.end();
    }
}

migrate().catch(err => {
    console.error('Migration failed:', err);
    process.exit(1);
});
