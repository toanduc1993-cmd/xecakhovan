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
 *
 * ⚠️ CHỈ dành cho giai đoạn TRƯỚC khi tách điểm tiêu dùng / điểm xét hạng.
 *    Điểm xét hạng (loyalty_point_type.kind = 'rank') có remaining = NULL là BẤT BIẾN
 *    — mọi câu quét `remaining > 0` dựa vào đó để bỏ qua loại điểm này. Bước 1 và 2 đã
 *    loại trừ kind='rank'; đừng gỡ điều kiện đó.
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
               AND EXISTS (SELECT 1 FROM loyalty_point_type pt
                            WHERE pt.id = t.point_type AND pt.kind <> 'rank')
               AND EXISTS (
                 SELECT 1 FROM ${TABLE} d
                  WHERE d.event_ref = 'expiry:' || t.id::text
                    AND d.reason = 'expiry_deduct'
               )
        `);
        console.log(`  → ${r1.rowCount} rows updated`);

        console.log('Step 2: Setting remaining = points for other award TXs (best-effort)...');
        const r2 = await pool.query(`
            UPDATE ${TABLE} t
               SET remaining = points
             WHERE t.points > 0
               AND t.remaining IS NULL
               AND EXISTS (SELECT 1 FROM loyalty_point_type pt
                            WHERE pt.id = t.point_type AND pt.kind <> 'rank')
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
