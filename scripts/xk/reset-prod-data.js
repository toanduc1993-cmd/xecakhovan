/**
 * Xoá dữ liệu thử của XECA Kho vận trước khi chạy đơn thật (SPEC-ycbs01 §14 bước 7, T1). Arch Lead duyệt 28/10/2026.
 *
 *   node scripts/xk/reset-prod-data.js                               # chạy thử: in số dòng sẽ xoá, KHÔNG ghi
 *   node scripts/xk/reset-prod-data.js --apply --db <tên DB>         # chạy thật
 *   node scripts/xk/reset-prod-data.js --apply --db <tên DB> --reset-codes   # + đánh số lại mã KV / chuyến từ 1
 *
 * - Chỉ xoá dữ liệu nghiệp vụ (DATA_TABLES): yêu cầu, dòng hàng, mốc, chứng từ, nhật ký in, lượt phí, bảng kê, outbox/inbox,
 *   thông báo, cảnh báo, chuyến.
 * - GIỮ cấu hình (KEEP_TABLES): kho trung chuyển và người gán, bảng giá, ngày lễ, nhóm Telegram chủ hàng, thiết bị app;
 *   tài khoản, role, setting, Service Provider không đụng tới.
 * - Chạy thật phải gõ đúng tên DB đang kết nối (--db) — chống chạy nhầm DB. Một transaction: lỗi thì không xoá gì.
 * - Không xoá file ảnh / chứng từ trên kho lưu trữ (giai đoạn 1 chưa xoá ảnh — SPEC-ycbs01 §12.4).
 * - Phía Lilog BTCOM không bị ảnh hưởng: vận đơn / phiếu kho thử trên Lilog BTCOM xử lý riêng bên đó.
 * Chỉ chạy thật khi được duyệt tại thời điểm chạy (CLAUDE.md: DB dùng chung / production).
 */
const config = require('../../config');
const DB = require('../../core/db');
const Auth = require('../../core/auth');

// Con trước cha — TRUNCATE một lệnh cho cả danh sách nên thứ tự chỉ để đọc cho dễ.
const DATA_TABLES = [
    'kv_statement_feedback', 'kv_statement', 'kv_charge',
    'kv_document_file', 'kv_document_print', 'kv_document',
    'kv_checkpoint_line', 'kv_checkpoint', 'kv_outbox', 'kv_inbox', 'kv_notice', 'kv_alert',
    // YCBS-03 đợt 3, Gói F: phiếu Báo lệch tồn (dữ liệu nghiệp vụ)
    'kv_stock_report',
    'kv_request_line', 'kv_request', 'kv_trip',
];
const KEEP_TABLES = ['kv_hub', 'kv_hub_user', 'kv_tariff', 'kv_holiday', 'kv_owner', 'kv_device'];
const SEQUENCES = ['kv_request_code_seq', 'kv_trip_code_seq'];
const MATVIEWS = ['kv_mv_charge_month'];

function parseArgs(argv){
    const i = argv.indexOf('--db');
    return {apply: argv.includes('--apply'), db: i >= 0 ? argv[i + 1] : null, resetCodes: argv.includes('--reset-codes')};
}

/** Kiểm điều kiện chạy thật; trả lỗi (chuỗi) hoặc null. */
function checkApply(args, currentDb){
    if (!args.apply) return null;
    if (!args.db) return 'Chạy thật phải có --db <tên DB đang kết nối>';
    if (args.db !== currentDb) return `--db ${args.db} khác DB đang kết nối (${currentDb}) — dừng`;
    return null;
}

/** Câu lệnh chạy thật, theo thứ tự. */
function statements(existing, {resetCodes}){
    const tables = DATA_TABLES.filter(t => existing.has(t));
    const out = [];
    if (tables.length) out.push(`TRUNCATE ${tables.join(', ')}`);
    if (resetCodes) for (const s of SEQUENCES) if (existing.has(s)) out.push(`ALTER SEQUENCE ${s} RESTART WITH 1`);
    for (const mv of MATVIEWS) if (existing.has(mv)) out.push(`REFRESH MATERIALIZED VIEW ${mv}`);
    return out;
}

async function boot(){
    const app = {config, getContext: () => ({user: {username: 'script', admin: true}})};
    app.auth = new Auth(app, config.security);
    app.log = require('template-core/services/logger');
    app.log.init({path: 'console', rotate: false, level: 'warn'});
    app.logger = app.log.getLogger('app');
    app.db = new DB(app);
    await app.db.connect(config.database);
    return app;
}

async function main(){
    const args = parseArgs(process.argv.slice(2));
    const app = await boot();
    const pool = app.db.pool;
    try {
        const dbName = (await pool.query('SELECT current_database() AS d')).rows[0].d;
        const rel = await pool.query(`SELECT relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = current_schema() AND c.relkind IN ('r', 'S', 'm') AND relname = ANY($1)`,
        [DATA_TABLES.concat(KEEP_TABLES, SEQUENCES, MATVIEWS)]);
        const existing = new Set(rel.rows.map(r => r.relname));
        console.log(`DB: ${dbName}${args.apply ? '' : ' — CHẠY THỬ, không ghi'}\n`);
        console.log('Sẽ xoá:');
        for (const t of DATA_TABLES){
            const n = existing.has(t) ? (await pool.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n : null;
            console.log(`  ${t.padEnd(24)} ${n === null ? '(không có bảng)' : n}`);
        }
        console.log('\nGiữ nguyên:');
        for (const t of KEEP_TABLES){
            const n = existing.has(t) ? (await pool.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n : null;
            console.log(`  ${t.padEnd(24)} ${n === null ? '(không có bảng)' : n}`);
        }
        const sql = statements(existing, args);
        console.log(`\nLệnh:\n  ${sql.join(';\n  ')};`);
        const err = checkApply(args, dbName);
        if (err){
            console.error(`\n${err}`);
            process.exitCode = 2;
            return;
        }
        if (!args.apply){
            console.log(`\nChạy thật: node scripts/xk/reset-prod-data.js --apply --db ${dbName}${args.resetCodes ? ' --reset-codes' : ''}`);
            return;
        }
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            for (const s of sql) await client.query(s);
            await client.query('COMMIT');
        } catch (e){
            await client.query('ROLLBACK');
            throw e;
        } finally {
            client.release();
        }
        console.log('\nĐã xoá dữ liệu thử.');
    } finally {
        await pool.end();
    }
}

if (require.main === module){
    // Kết nối Redis của Db giữ tiến trình sống: thoát hẳn khi xong.
    main().then(() => process.exit(process.exitCode || 0), e => {
        console.error(`[reset-prod-data] Lỗi: ${e.message}`);
        process.exit(1);
    });
}

module.exports = {DATA_TABLES, KEEP_TABLES, SEQUENCES, parseArgs, checkApply, statements};
