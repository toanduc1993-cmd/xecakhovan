/**
 * Backfill 1 lần: tái dựng & ghi lịch sử thăng hạng đã MẤT vào loyalty_member_tier_history,
 * suy từ sổ cái điểm bất biến (xem lib/tier_reconstruct.js).
 *
 * An toàn & idempotent:
 *   - Mặc định DRY-RUN (chỉ in ra). Phải truyền --apply mới ghi DB.
 *   - Bỏ qua mọi (member, point_type) ĐÃ có history "thật" (reason <> 'reconstructed')
 *     → không đụng dữ liệu gốc.
 *   - Các dòng tái dựng ghi với reason='reconstructed'. Chạy lại sẽ xoá dòng
 *     'reconstructed' cũ của cặp đó rồi ghi lại → không nhân đôi.
 *
 * Dùng:
 *   node modules/loyalty/scripts/backfill_tier_history.js            # dry-run toàn bộ
 *   node modules/loyalty/scripts/backfill_tier_history.js --apply    # ghi toàn bộ
 *   node modules/loyalty/scripts/backfill_tier_history.js --member 1 # giới hạn 1 member
 *   node modules/loyalty/scripts/backfill_tier_history.js --member 1 --apply
 *
 * ⚠️ Sau khi tách điểm tiêu dùng / điểm xét hạng: ledger của loại điểm xét hạng chỉ có dữ
 *    liệu TỪ ĐẦU NĂM CUTOVER (script cutover chỉ mirror năm hiện tại), trong khi lịch sử hạng
 *    các năm trước đã được chuyển sang loại điểm đó. Cặp nào có history thật vẫn được skip an
 *    toàn; nhưng cặp mà history CHỈ gồm dòng 'reconstructed' sẽ bị tái dựng lại từ ledger thiếu
 *    → mất phần trước năm cutover. Kiểm bằng dry-run trước khi --apply.
 */

const { Pool } = require('pg');
const config = require('../../../config');
const { reconstruct } = require('../lib/tier_reconstruct');

const RECON_REASON = 'reconstructed';

function pgParams() {
    const pg = (config.database && config.database.pg) || {};
    // config.host có thể dính tiền tố scheme — chuẩn hoá về hostname thuần.
    const host = String(pg.host || 'localhost').replace(/^.*:\/\//, '').replace(/[/:].*$/, '');
    return {
        host, port: pg.port, user: pg.user, database: pg.database,
        password: pg.password, ssl: pg.ssl,
    };
}

function parseArgs(argv) {
    const a = { apply: false, member: null };
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === '--apply') a.apply = true;
        else if (argv[i] === '--member') a.member = parseInt(argv[++i]);
    }
    return a;
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    const pool = new Pool(pgParams());
    const client = await pool.connect();
    try {
        const members = args.member
            ? [{ id: args.member }]
            : (await client.query('SELECT id FROM loyalty_member ORDER BY id')).rows;

        let scanned = 0, skippedReal = 0, pairsWritten = 0, rowsWritten = 0;
        if (!args.apply) console.log('*** DRY-RUN — chưa ghi gì. Thêm --apply để ghi. ***\n');

        for (const mem of members) {
            scanned++;
            const events = await reconstruct(client, { memberId: mem.id });
            if (!events.length) continue;

            // Gom theo point_type để xét idempotency từng cặp (member, point_type).
            const byPt = {};
            for (const e of events) (byPt[e.point_type] = byPt[e.point_type] || []).push(e);

            for (const ptId of Object.keys(byPt)) {
                const existing = (await client.query(
                    `SELECT reason, count(*) AS n FROM loyalty_member_tier_history
                      WHERE member=$1 AND point_type=$2 GROUP BY reason`,
                    [mem.id, ptId]
                )).rows;
                const hasReal = existing.some(r => r.reason !== RECON_REASON && Number(r.n) > 0);
                if (hasReal) { skippedReal++; continue; }

                const evs = byPt[ptId];
                console.log(`member ${mem.id}, point_type ${ptId}: ${evs.length} sự kiện tái dựng`
                    + evs.map(e => `\n    ${new Date(e.changed_at).toISOString().slice(0,10)} `
                        + `${e.old_tier ?? 'null'} → ${e.new_tier ?? 'null'}`).join(''));

                if (!args.apply) continue;

                await client.query('BEGIN');
                try {
                    await client.query(
                        `DELETE FROM loyalty_member_tier_history
                          WHERE member=$1 AND point_type=$2 AND reason=$3`,
                        [mem.id, ptId, RECON_REASON]
                    );
                    for (const e of evs) {
                        await client.query(
                            `INSERT INTO loyalty_member_tier_history
                                (member, point_type, old_tier, new_tier, changed_at, reason)
                             VALUES ($1,$2,$3,$4,$5,$6)`,
                            [e.member, e.point_type, e.old_tier, e.new_tier, e.changed_at, RECON_REASON]
                        );
                        rowsWritten++;
                    }
                    await client.query('COMMIT');
                    pairsWritten++;
                } catch (e) {
                    await client.query('ROLLBACK');
                    console.error(`  LỖI member ${mem.id} pt ${ptId}:`, e.message);
                }
            }
        }

        console.log(`\nTổng: quét ${scanned} member, bỏ qua ${skippedReal} cặp đã có history thật.`);
        if (args.apply) console.log(`Đã ghi ${rowsWritten} dòng / ${pairsWritten} cặp (reason='${RECON_REASON}').`);
        else console.log('Dry-run xong. Thêm --apply để ghi.');
    } finally {
        client.release();
        await pool.end();
    }
}

main().catch(e => { console.error('FATAL', e); process.exit(1); });
