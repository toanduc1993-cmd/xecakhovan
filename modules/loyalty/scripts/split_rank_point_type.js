/**
 * CUTOVER: tách một loại điểm đang chạy thành điểm TIÊU DÙNG + điểm XÉT HẠNG.
 *
 * Nhận mã loại điểm gốc (VD `btnet`), rồi tự làm hết:
 *   pha 0  Snapshot  — lưu member → tier hiện tại ra file JSON (đối chiếu & rollback)
 *   pha 1  Validate  — loại gốc tồn tại, kind='spend'; loại rank chưa có (có rồi → resume)
 *   pha 2  Tạo loại  — <code>_xh, kind='rank', value_per_point = NULL
 *   pha 3  Reward    — nhân bản dòng reward của chương trình ĐANG CHẠY sang loại rank (1:1)
 *                      ⇒ T = thời điểm pha này chạy xong
 *   pha 4  Backfill  — mirror giao dịch năm nay của loại gốc sang loại rank (created_at < T)
 *   pha 4b Bù trả    — bù return_deduct cho phiếu trả chấp nhận trong [T, now]
 *   pha 5  Ladder    — MỘT transaction: UPDATE point_type trên loyalty_tier,
 *                      loyalty_member_tier, loyalty_member_tier_history
 *   pha 6  Recompute — recompute_all_tiers() rồi đối chiếu với snapshot pha 0
 *
 * Vì sao thứ tự này: bật tích điểm xét hạng TRƯỚC (pha 3) thì không có khoảng thời gian nào
 * đơn hàng bị mất điểm xét hạng; chuyển ladder CUỐI (pha 5) thì hạng khách không đổi cho tới
 * khi mọi dữ liệu đã sẵn sàng.
 *
 * Vì sao pha 5 là UPDATE tại chỗ chứ không nhân bản ladder: ba bảng config lưu TIER ID trong
 * JSONB (loyalty_program_condition.config.tiers, loyalty_spend_policy_condition.config.tiers,
 * loyalty_spend_policy_limit.config.by_tier[].tier). Nhân bản sinh tier ID mới → cả 3 trỏ vào
 * bậc hạng không còn ai giữ → điều kiện im lặng false, cap im lặng rơi về mặc định.
 * Giữ nguyên tier ID là điều kiện để không phải remap JSONB.
 *
 * An toàn:
 *   - Mặc định DRY-RUN. Phải có --apply mới ghi.
 *   - Mỗi pha check-before-write → chạy lại được sau khi đứt giữa chừng.
 *   - --rollback đảo ngược pha 5 (UPDATE point_type về loại gốc) + gỡ reward rank.
 *
 * Dùng:
 *   node modules/loyalty/scripts/split_rank_point_type.js --point-type BTNET             # dry-run
 *   node modules/loyalty/scripts/split_rank_point_type.js --point-type BTNET --dry-run   # như trên
 *   node modules/loyalty/scripts/split_rank_point_type.js --point-type BTNET --apply     # ghi thật
 *   node modules/loyalty/scripts/split_rank_point_type.js --point-type BTNET --rollback --apply
 *
 * Loại điểm xét hạng sinh ra mang mã <gốc>_XH (hoặc <gốc>_xh nếu mã gốc viết thường) —
 * hậu tố chỉ để người đọc dễ nhận ra, ngữ nghĩa nằm ở cột kind.
 */

const fs = require('fs');
const path = require('path');
const modulePath = require('../../../core/lib/module-path'); // "transport" → modules/transport; "@scope/tên" → gói npm
const config = require('../../../config');
const core = require('template-core');
const DB = require('template-core/db');
const Auth = require('template-core/auth');
const logger = require('template-core/services/logger');

const ledger = require('../lib/ledger');
const scheduler = require('../scheduler');
const { REASONS, POINT_KIND } = require('../models/const');

const SYSTEM = { user: { username: 'system', admin: true } };

// Đúng tập reason mà ytd_earned đọc — mirror nhiều hơn là thừa, ít hơn là sai hạng.
const EARN_REASONS = [REASONS.PROGRAM_AWARD, REASONS.MANUAL_ADJUST, REASONS.RETURN_DEDUCT];
const MIRROR_PREFIX = 'rankmirror:';

function parseArgs(argv) {
    const a = { apply: false, dryRun: false, rollback: false, pointType: null, before: null, snapshotDir: null };
    for (let i = 0; i < argv.length; i++) {
        const k = argv[i];
        if (k === '--apply') a.apply = true;
        // --dry-run là mặc định; nhận cờ này để không bắt bẻ người gõ thứ hiển nhiên.
        // Gõ cả hai thì dry-run thắng — phía an toàn.
        else if (k === '--dry-run') a.dryRun = true;
        else if (k === '--rollback') a.rollback = true;
        else if (k === '--point-type') a.pointType = String(argv[++i] || '').trim();
        else if (k === '--before') a.before = String(argv[++i]);
        else if (k === '--snapshot-dir') a.snapshotDir = String(argv[++i]);
        else throw new Error('Tham số không hiểu: ' + k);
    }
    if (!a.pointType) throw new Error('Thiếu --point-type <mã loại điểm gốc>');
    if (a.dryRun) a.apply = false;
    return a;
}

async function boot() {
    // Dựng app THẬT: ghi sổ cái đi qua db.log() → SysLog, mà model base gọi
    // app.getContext() (AsyncLocalStorage) để lấy user.
    const app = new core.app(path.join(__dirname, '..', '..', '..', 'config', 'index'));
    core.current_app = app;
    app.auth = new Auth(app, config.security);
    app.log = logger;
    app.log.init({ ...config.log, level: process.env.LOG_LEVEL || 'warn' });
    app.logger = app.log.getLogger('loyalty-split-rank');

    const db = new DB(app);
    await db.connect(config.database);
    app.db = db;

    for (const name of config.modules) {
        const dir = modulePath.resolve(name);
        let mod;
        try {
            mod = require(dir);
        } catch (e) {
            app.logger.warn({ module: name, err: e.message }, 'bỏ qua module không nạp được');
            continue;
        }
        if (!mod.models) continue;
        for (const file of mod.models) {
            db.register(file, require(path.join(dir, 'models', file)));
        }
    }
    return { app, db };
}

// ───────────────────────── pha 0: snapshot ─────────────────────────

async function snapshot_tiers(db) {
    const rs = await db.pool.query(`
        SELECT mt.member, mt.point_type, mt.tier, lm.owner, lm.customer,
               t.code AS tier_code, pt.code AS point_type_code
          FROM loyalty_member_tier mt
          JOIN loyalty_member lm ON lm.id = mt.member
          LEFT JOIN loyalty_tier t ON t.id = mt.tier
          JOIN loyalty_point_type pt ON pt.id = mt.point_type
      ORDER BY mt.member, mt.point_type
    `);
    return rs.rows;
}

function write_snapshot(rows, dir) {
    const target = dir || path.join(__dirname, '..', '..', '..', 'tmp');
    fs.mkdirSync(target, { recursive: true });
    // Không dùng Date.now() trong tên file để 2 lần chạy cùng ngày ghi đè nhau thay vì
    // đẻ ra một đống file — snapshot cần tra được, không cần lưu trữ vô hạn.
    const file = path.join(target, `loyalty-tier-snapshot-${new Date().toISOString().slice(0, 10)}.json`);
    fs.writeFileSync(file, JSON.stringify(rows, null, 2));
    return file;
}

// ───────────────────────── pha 1-2: loại điểm ─────────────────────────

async function resolve_source(db, code) {
    const PointType = db.getModel('loyalty.point.type', SYSTEM);
    const found = await PointType._search([['code', '=', code]], {});
    if (!found.length) {
        const all = await PointType._search([], { orderBy: ['id', 'asc'] });
        const list = all.map(p => `${p.code} (${p.kind || 'spend'})`).join(', ') || '(chưa có loại điểm nào)';
        throw new Error(`Không tìm thấy loại điểm mã "${code}".\nMã đang có: ${list}`);
    }
    if (found.length > 1) throw new Error(`Mã "${code}" khớp ${found.length} loại điểm — chỉ định rõ hơn`);
    const src = found[0];
    if (src.kind === POINT_KIND.RANK) {
        throw new Error(`Loại điểm "${code}" đã là loại xét hạng — không có gì để tách`);
    }
    return src;
}

async function ensure_rank_type(db, src, apply) {
    const PointType = db.getModel('loyalty.point.type', SYSTEM);
    // Theo dạng chữ của mã gốc: BTNET → BTNET_XH, btnet → btnet_xh.
    // Hậu tố chỉ để người đọc dễ nhận ra; ngữ nghĩa nằm ở cột kind.
    const suffix = src.code === src.code.toUpperCase() ? '_XH' : '_xh';
    const code = `${src.code}${suffix}`;
    const existing = await PointType._search([['code', '=', code]], {});
    if (existing.length) {
        const pt = existing[0];
        if (pt.kind !== POINT_KIND.RANK) {
            throw new Error(`Loại điểm "${code}" đã tồn tại nhưng KHÔNG phải kind='rank' — dừng để tránh ghi nhầm`);
        }
        // Cặp tạo trước khi có cột rank_of (hoặc bị gỡ dây) — nối lại, không thì view
        // vw_loyalty_member_points không gộp được và màn thành viên mất hạng.
        if (pt.rank_of !== src.id) {
            if (pt.rank_of != null) {
                throw new Error(`Loại điểm "${code}" đang nối với loại điểm id ${pt.rank_of}, không phải "${src.code}" (id ${src.id}) — kiểm tra lại trước khi chạy`);
            }
            console.log(`  pha 2: loại điểm "${code}" đã có (id ${pt.id}) nhưng CHƯA nối — sẽ nối rank_of = ${src.id}`);
            if (apply) {
                await PointType.write({ id: pt.id, rank_of: src.id });
                return await PointType.findById(pt.id);
            }
            return pt;
        }
        console.log(`  pha 2: loại điểm "${code}" đã có (id ${pt.id}), đã nối — chế độ resume`);
        return pt;
    }
    console.log(`  pha 2: sẽ tạo loại điểm "${code}" (kind=rank, không có giá trị quy đổi)`);
    if (!apply) return null;
    const created = await PointType.write({
        owner: src.owner,
        code,
        name: `${src.name} (xét hạng)`,
        description: `Điểm xét hạng tách từ "${src.name}". Không tiêu được.`,
        active: true,
        kind: POINT_KIND.RANK,
        rank_of: src.id,
        value_per_point: null,
    });
    return await PointType.findById(created.id);
}

// ───────────────────────── pha 3: nhân bản reward ─────────────────────────

/** Khoá nhận diện một dòng reward: provider + config đã chuẩn hoá thứ tự khoá. */
function reward_key(r) {
    const cfg = r.config || {};
    const canon = JSON.stringify(Object.keys(cfg).sort().map(k => [k, cfg[k]]));
    return `${r.reward_provider}|${canon}`;
}

async function clone_rewards(db, src, rankPt, apply) {
    const Reward = db.getModel('loyalty.program.reward', SYSTEM);
    const rs = await db.pool.query({
        text: `SELECT r.* FROM loyalty_program_reward r
                 JOIN loyalty_program p ON p.id = r.program
                WHERE r.point_type = $1
                  AND p.deleted_at IS NULL
                  AND p.active = true
                  AND (p.expires_date IS NULL OR p.expires_date >= NOW())`,
        values: [src.id],
    });

    // Dòng reward loại rank đã có, gom theo chương trình để check trùng.
    const existingByProgram = new Map();
    if (rankPt) {
        const ex = await db.pool.query({
            text: `SELECT program, reward_provider, config FROM loyalty_program_reward WHERE point_type = $1`,
            values: [rankPt.id],
        });
        for (const r of ex.rows) {
            if (!existingByProgram.has(r.program)) existingByProgram.set(r.program, new Set());
            existingByProgram.get(r.program).add(reward_key(r));
        }
    }

    let created = 0, skipped = 0, delegated = 0;
    for (const r of rs.rows) {
        // KHÔNG nhân bản run_program: provider này không đọc point_type — lib/engine.js gặp nó
        // là delegate sang sub-program rồi continue. Điểm thật do reward của SUB-PROGRAM sinh,
        // và sub-program đó đã nằm trong vòng lặp này rồi (nếu đang active). Nhân bản chỉ tạo
        // ra một lần chạy sub-program thừa — idempotency chặn nên vô hại, nhưng là rác.
        if (r.reward_provider === 'run_program') { delegated++; continue; }

        // Check trùng theo provider + config, KHÔNG theo (program, point_type, provider):
        // một chương trình được phép có nhiều reward cùng provider khác config.
        const seen = existingByProgram.get(r.program);
        if (seen && seen.has(reward_key(r))) { skipped++; continue; }

        console.log(`  pha 3: chương trình ${r.program} — nhân bản reward "${r.reward_provider}" sang loại xét hạng`);
        if (!apply) { created++; continue; }
        await Reward.write({
            program: r.program,
            reward_provider: r.reward_provider,
            point_type: rankPt.id,
            config: r.config || {},
            notes: (r.notes ? r.notes + ' — ' : '') + 'điểm xét hạng (nhân bản 1:1)',
            ordering: (r.ordering || 0) + 100,
        });
        if (seen) seen.add(reward_key(r));
        created++;
    }
    console.log(`  pha 3: ${created} dòng reward nhân bản, ${skipped} đã có sẵn`
        + (delegated ? `, ${delegated} dòng run_program bỏ qua (điểm do sub-program sinh)` : ''));
    return { created, skipped, delegated };
}

/**
 * Mốc cutover T = lúc chương trình bắt đầu award vào loại rank.
 *
 * Suy từ DB (created_at sớm nhất của các dòng reward loại rank) thay vì giữ trong biến của
 * tiến trình: chạy lại script phải đọc ra đúng T của lần đầu, không phải T mới — nếu không,
 * giao dịch phát sinh giữa 2 lần chạy sẽ vừa được chương trình award vừa bị mirror = nhân đôi.
 */
async function resolve_T(db, rankPt, override) {
    if (override) return new Date(override);
    if (!rankPt) return new Date();
    const rs = await db.pool.query({
        text: `SELECT MIN(created_at) AS t FROM loyalty_program_reward WHERE point_type = $1`,
        values: [rankPt.id],
    });
    return rs.rows[0].t ? new Date(rs.rows[0].t) : new Date();
}

// ───────────────────────── pha 4: backfill ─────────────────────────

async function backfill(db, src, rankPt, T, apply) {
    const rs = await db.pool.query({
        text: `SELECT t.id, t.owner, t.customer, t.program, t.sale_order,
                      t.points, t.reason, t.created_at
                 FROM loyalty_point_transaction t
                WHERE t.point_type = $1
                  AND t.reason = ANY($2)
                  AND t.created_at >= DATE_TRUNC('year', NOW())
                  AND t.created_at < $3
             ORDER BY t.created_at ASC, t.id ASC`,
        values: [src.id, EARN_REASONS, T],
    });

    // Idempotency: event_ref 'rankmirror:<tx_id>' + partial unique index cùng tên.
    // KHÔNG dùng ledger.has_awarded() — nó return false ngay khi program rỗng, mà mirror
    // của manual_adjust có program = NULL.
    const done = new Set();
    if (rankPt) {
        const ex = await db.pool.query({
            text: `SELECT event_ref FROM loyalty_point_transaction
                    WHERE point_type = $1 AND event_ref LIKE $2`,
            values: [rankPt.id, MIRROR_PREFIX + '%'],
        });
        for (const r of ex.rows) done.add(r.event_ref);
    }

    let written = 0, already = 0, failed = 0;
    for (const tx of rs.rows) {
        const eventRef = MIRROR_PREFIX + tx.id;
        if (done.has(eventRef)) { already++; continue; }
        if (!apply) { written++; continue; }
        try {
            await ledger.award_points(db, {
                owner: tx.owner,
                customer: tx.customer,
                point_type: rankPt.id,
                program: tx.program || null,
                sale_order: tx.sale_order || null,
                event_ref: eventRef,
                points: Number(tx.points),
                reason: tx.reason,
                // Giữ ngày gốc: point.monthly / balance.monthly phân bổ theo tháng, không nắn
                // thì toàn bộ điểm xét hạng của cả năm dồn vào tháng chạy script.
                created_at: tx.created_at,
                // Hạng tính một lần ở pha 6: recompute từng dòng sẽ đẻ ra hàng trăm sự kiện
                // "thăng hạng" giả đề ngày hôm nay trong loyalty_member_tier_history.
                skip_recompute: true,
                meta: { rank_mirror_of: tx.id, source_point_type: src.id },
            });
            written++;
        } catch (e) {
            failed++;
            console.error(`  ! mirror tx ${tx.id} lỗi: ${e.message}`);
        }
    }
    console.log(`  pha 4: ${rs.rows.length} giao dịch nguồn → ${written} mirror, ${already} đã có, ${failed} lỗi`);
    return { written, already, failed };
}

/**
 * Pha 4b — bù return_deduct cho phiếu trả được chấp nhận trong [T, now].
 *
 * Cửa sổ hở: đơn đặt TRƯỚC T, trả hàng sau T nhưng trước khi pha 4 mirror tới đơn đó →
 * worker tìm giao dịch award loại rank để trừ, chưa có → không trừ. Rồi pha 4 mirror dòng
 * award (created_at < T) nhưng bỏ qua dòng return_deduct (created_at > T) → khách giữ
 * nguyên điểm xét hạng của đơn đã trả.
 */
async function fix_returns(db, src, rankPt, T, apply) {
    const rs = await db.pool.query({
        text: `SELECT d.id, d.owner, d.customer, d.program, d.sale_order, d.points, d.event_ref
                 FROM loyalty_point_transaction d
                WHERE d.point_type = $1
                  AND d.reason = $2
                  AND d.created_at >= $3
                  AND NOT EXISTS (
                        SELECT 1 FROM loyalty_point_transaction m
                         WHERE m.point_type = $4 AND m.event_ref = $5 || d.id::text
                  )
             ORDER BY d.created_at ASC, d.id ASC`,
        values: [src.id, REASONS.RETURN_DEDUCT, T, rankPt ? rankPt.id : -1, MIRROR_PREFIX],
    });
    let written = 0;
    for (const tx of rs.rows) {
        console.log(`  pha 4b: bù trừ ${tx.points} điểm xét hạng cho đơn ${tx.sale_order || '—'}`);
        if (!apply) { written++; continue; }
        await ledger.award_points(db, {
            owner: tx.owner, customer: tx.customer, point_type: rankPt.id,
            program: tx.program || null, sale_order: tx.sale_order || null,
            event_ref: MIRROR_PREFIX + tx.id,
            points: Number(tx.points),
            reason: REASONS.RETURN_DEDUCT,
            skip_recompute: true,
            meta: { rank_mirror_of: tx.id, straddled_cutover: true },
        });
        written++;
    }
    console.log(`  pha 4b: ${written} dòng bù`);
    return written;
}

// ───────────────────────── pha 5: chuyển ladder ─────────────────────────

const LADDER_TABLES = ['loyalty_tier', 'loyalty_member_tier', 'loyalty_member_tier_history'];

async function move_ladder(db, fromId, toId, apply) {
    const counts = {};
    for (const table of LADDER_TABLES) {
        const rs = await db.pool.query({
            text: `SELECT COUNT(*) AS n FROM ${table} WHERE point_type = $1`,
            values: [fromId],
        });
        counts[table] = parseInt(rs.rows[0].n);
        console.log(`  pha 5: ${table} — ${counts[table]} dòng sẽ chuyển sang loại xét hạng`);
    }
    if (!apply) return counts;

    // Một transaction: ba bảng phải chuyển cùng nhau, nếu không hạng sẽ trỏ vào ladder
    // nằm ở loại điểm khác.
    const client = await db.pool.connect();
    try {
        await client.query('BEGIN');
        for (const table of LADDER_TABLES) {
            await client.query({
                text: `UPDATE ${table} SET point_type = $1 WHERE point_type = $2`,
                values: [toId, fromId],
            });
        }
        await client.query('COMMIT');
    } catch (e) {
        await client.query('ROLLBACK');
        throw e;
    } finally {
        client.release();
    }
    return counts;
}

// ───────────────────────── pha 6: đối chiếu ─────────────────────────

/**
 * Đối chiếu hạng trước/sau cutover.
 *
 * Khoá theo MEMBER chứ không theo (member, point_type): pha 5 đổi chính point_type nên khoá
 * theo cặp sẽ báo mọi dòng đều "đổi". Câu hỏi cần trả lời là "có ai đổi hạng không", và
 * so tier_code (mã hạng) — tier ID giữ nguyên qua cutover nhưng mã mới là thứ người đọc hiểu.
 */
function compare(before, after) {
    const key = (r) => `${r.member}`;
    const beforeMap = new Map();
    for (const r of before) if (r.tier != null) beforeMap.set(key(r), r.tier_code);
    const afterMap = new Map();
    for (const r of after) if (r.tier != null) afterMap.set(key(r), r.tier_code);

    const diffs = [];
    for (const [k, v] of beforeMap) {
        const now = afterMap.get(k);
        if (now !== v) diffs.push({ member: k, before: v, after: now || null });
    }
    for (const [k, v] of afterMap) {
        if (!beforeMap.has(k)) diffs.push({ member: k, before: null, after: v });
    }
    return diffs;
}

// ───────────────────────── rollback ─────────────────────────

async function rollback(db, src, rankPt, apply) {
    if (!rankPt) throw new Error('Không tìm thấy loại điểm xét hạng — không có gì để rollback');
    console.log('ROLLBACK: chuyển ladder về loại điểm gốc + gỡ reward loại xét hạng');
    await move_ladder(db, rankPt.id, src.id, apply);

    const rs = await db.pool.query({
        text: `SELECT id, program FROM loyalty_program_reward WHERE point_type = $1`,
        values: [rankPt.id],
    });
    console.log(`  gỡ ${rs.rows.length} dòng reward loại xét hạng`);
    if (apply) {
        const Reward = db.getModel('loyalty.program.reward', SYSTEM);
        for (const r of rs.rows) await Reward.remove([['id', '=', r.id]]);
    }
    console.log('  Dòng ledger rankmirror:* giữ lại (vô hại — không ladder nào trỏ tới).');
    console.log('  Chạy lại recompute_all_tiers rồi đối chiếu với snapshot.');
    if (apply) await scheduler.recompute_all_tiers(db);
}

// ───────────────────────── main ─────────────────────────

async function main() {
    const args = parseArgs(process.argv.slice(2));
    const { db } = await boot();

    console.log(args.apply ? '=== CHẾ ĐỘ GHI (--apply) ===' : '=== DRY-RUN (thêm --apply để ghi) ===');

    const src = await resolve_source(db, args.pointType);
    console.log(`Loại điểm gốc: ${src.code} (id ${src.id}, chủ hàng ${src.owner ?? 'global'})`);

    const before = await snapshot_tiers(db);
    const snapFile = args.apply ? write_snapshot(before, args.snapshotDir) : null;
    console.log(`  pha 0: ${before.length} dòng hạng` + (snapFile ? ` → ${snapFile}` : ' (dry-run, không ghi file)'));

    const PointType = db.getModel('loyalty.point.type', SYSTEM);
    const rankSuffix = src.code === src.code.toUpperCase() ? '_XH' : '_xh';
    const existingRank = await PointType._search([['code', '=', `${src.code}${rankSuffix}`]], {});

    if (args.rollback) {
        await rollback(db, src, existingRank[0] || null, args.apply);
        return;
    }

    const rankPt = await ensure_rank_type(db, src, args.apply) || existingRank[0] || null;

    await clone_rewards(db, src, rankPt, args.apply);

    const T = await resolve_T(db, rankPt, args.before);
    console.log(`  mốc cutover T = ${T.toISOString()}`);

    await backfill(db, src, rankPt, T, args.apply);
    if (rankPt) await fix_returns(db, src, rankPt, T, args.apply);

    await move_ladder(db, src.id, rankPt ? rankPt.id : -1, args.apply);

    if (args.apply) {
        await scheduler.recompute_all_tiers(db);
        const after = await snapshot_tiers(db);
        const diffs = compare(before, after);
        if (!diffs.length) {
            console.log('  pha 6: hạng KHỚP 100% với snapshot trước cutover ✓');
        } else {
            console.log(`  pha 6: ⚠ ${diffs.length} member đổi hạng — KIỂM TRA NGAY:`);
            for (const d of diffs.slice(0, 50)) {
                console.log(`    member ${d.member}: ${d.before || '—'} → ${d.after || '—'}`);
            }
            if (diffs.length > 50) console.log(`    ... và ${diffs.length - 50} member nữa`);
        }
    } else {
        console.log('  pha 6: (dry-run) chạy với --apply để recompute và đối chiếu hạng');
    }

    console.log('Xong.');
}

main()
    .then(() => process.exit(0))
    .catch((e) => { console.error(e); process.exit(1); });
