const config = require('../config'),
    DB = require('../core/db');

const Auth = require('../core/auth');

/**
 * 64C Việc 4 — Dọn lượt viếng thăm kẹt (rt_visit status=1 IN_PROGRESS treo lâu).
 * Bối cảnh: sale cài lại App (mất DB local) không check-out được lượt treo → kẹt.
 * Chạy trên môi trường App đang test (server), KHÔNG chạy tự động:
 *   node scripts/fix_visit_stuck.js list --hours 24
 *   node scripts/fix_visit_stuck.js cancel --visit <id> --reason "..."        (dry-run)
 *   node scripts/fix_visit_stuck.js cancel --visit <id> --reason "..." --yes  (ghi thật)
 *   node scripts/fix_visit_stuck.js close --visit <id> --reason "..." [--yes]      (64F: DONE+auto_closed)
 *   node scripts/fix_visit_stuck.js close-stale --hours 12 [--yes]                 (64F: quét + đóng hàng loạt)
 * Huỷ (status=9) thay vì close: không bịa lượt "hoàn tất" khi thiếu bước/ảnh checkout;
 * lý do + thời điểm ghi vào meta để tra soát.
 */
const app = { config: config };

const listCmd = {
    command: 'list',
    desc: 'Liệt kê visit IN_PROGRESS treo quá N giờ',
    builder: (yargs) => yargs.option('hours', { desc: 'Ngưỡng treo (giờ)', type: 'number', default: 24 }),
    handler: (argv) => { argv._handled = true; app._job = runList(argv); },
};

async function runList(argv) {
    const { rows } = await app.db.pool.query(
        `SELECT v.id, v.saleman, a.username, a.name AS saleman_name,
                    v.customer, c.name AS customer_name, v.client_uuid, v.checkin_at,
                    round(EXTRACT(EPOCH FROM (now() - v.checkin_at)) / 3600) AS hours_open
               FROM rt_visit v
               LEFT JOIN account a ON a.id = v.saleman
               LEFT JOIN wh_customer c ON c.id = v.customer
          WHERE v.status = 1 AND v.checkin_at < now() - ($1 || ' hours')::interval
          ORDER BY v.checkin_at`,
        [argv.hours]
    );
    if (!rows.length) {
        console.log(`Không có visit IN_PROGRESS treo quá ${argv.hours}h.`);
        return;
    }
    for (const r of rows) {
        console.log(`#${r.id} · sale=${r.username || r.saleman} (${r.saleman_name || '?'}) · KH=${r.customer_name || r.customer} · check-in=${r.checkin_at.toISOString()} · treo=${r.hours_open}h · uuid=${r.client_uuid}`);
    }
    const bySale = {};
    for (const r of rows) bySale[r.username || r.saleman] = (bySale[r.username || r.saleman] || 0) + 1;
    console.log(`\nTổng: ${rows.length} visit treo > ${argv.hours}h, thuộc ${Object.keys(bySale).length} sale:`, bySale);
}

const cancelCmd = {
    command: 'cancel',
    desc: 'Huỷ (status=9) một visit IN_PROGRESS theo id — dry-run nếu thiếu --yes',
    builder: (yargs) => yargs
        .option('visit', { desc: 'ID visit', type: 'number', demandOption: true })
        .option('reason', { desc: 'Lý do huỷ (bắt buộc, ghi vào meta)', type: 'string', demandOption: true })
        .option('yes', { desc: 'Ghi thật (mặc định dry-run)', type: 'boolean', default: false }),
    handler: (argv) => { argv._handled = true; app._job = runCancel(argv); },
};

async function runCancel(argv) {
    const { rows } = await app.db.pool.query(
        `SELECT v.id, v.status, a.username, c.name AS customer_name, v.checkin_at
               FROM rt_visit v
               LEFT JOIN account a ON a.id = v.saleman
               LEFT JOIN wh_customer c ON c.id = v.customer
          WHERE v.id = $1`,
        [argv.visit]
    );
    const v = rows[0];
    if (!v) throw new Error(`Không tìm thấy visit #${argv.visit}`);
    if (v.status !== 1) throw new Error(`Visit #${v.id} không ở trạng thái IN_PROGRESS (status=${v.status}) — không đụng.`);
    console.log(`Visit #${v.id} · sale=${v.username} · KH=${v.customer_name} · check-in=${v.checkin_at.toISOString()}`);
    if (!argv.yes) {
        console.log('DRY-RUN: chưa ghi gì. Thêm --yes để huỷ thật.');
        return;
    }
    const meta = { canceled_reason: argv.reason, canceled_by: 'fix_visit_stuck', canceled_at: new Date().toISOString() };
    const res = await app.db.pool.query(
        `UPDATE rt_visit SET status = 9, meta = COALESCE(meta, '{}'::jsonb) || $2::jsonb
          WHERE id = $1 AND status = 1`,
        [v.id, JSON.stringify(meta)]
    );
    console.log(res.rowCount === 1 ? `ĐÃ HUỶ visit #${v.id} (status=9, lý do trong meta).` : 'Không có dòng nào được cập nhật (status đã đổi?).');
}

// 64F — ĐÓNG (thay vì huỷ) lượt treo: status=2 + outcome='auto_closed' → VẪN tính đã viếng thăm
// (đã có ảnh check-in từ open). Dùng khi sale thực sự đã đến điểm nhưng quên check-out.
const closeCmd = {
    command: 'close',
    desc: "Đóng 1 visit IN_PROGRESS: status=2, outcome='auto_closed' — dry-run nếu thiếu --yes",
    builder: (yargs) => yargs
        .option('visit', { desc: 'ID visit', type: 'number', demandOption: true })
        .option('reason', { desc: 'Lý do (ghi vào meta)', type: 'string', demandOption: true })
        .option('yes', { desc: 'Ghi thật (mặc định dry-run)', type: 'boolean', default: false }),
    handler: (argv) => { argv._handled = true; app._job = runClose(argv); },
};

async function closeOne(v, reason, yes) {
    const opened = v.checkin_at ? v.checkin_at.toISOString() : '?';
    console.log(`Visit #${v.id} · sale=${v.username} · KH=${v.customer_name} · check-in=${opened}`);
    if (!yes) return false;
    const now = new Date();
    const duration = v.checkin_at ? Math.round((now - v.checkin_at) / 60000) : null;
    const meta = { auto_closed_reason: reason, auto_closed_by: 'fix_visit_stuck', auto_closed_at: now.toISOString() };
    const res = await app.db.pool.query(
        `UPDATE rt_visit
            SET status = 2, outcome = 'auto_closed', checkout_at = $2, duration_minutes = $3,
                meta = COALESCE(meta, '{}'::jsonb) || $4::jsonb
          WHERE id = $1 AND status = 1`,
        [v.id, now, duration, JSON.stringify(meta)]
    );
    console.log(res.rowCount === 1 ? `  → ĐÃ ĐÓNG #${v.id} (DONE, outcome=auto_closed).` : '  → Không cập nhật được (status đã đổi?).');
    return res.rowCount === 1;
}

async function runClose(argv) {
    const { rows } = await app.db.pool.query(
        `SELECT v.id, v.status, v.checkin_at, a.username, c.name AS customer_name
               FROM rt_visit v
               LEFT JOIN account a ON a.id = v.saleman
               LEFT JOIN wh_customer c ON c.id = v.customer
          WHERE v.id = $1`,
        [argv.visit]
    );
    const v = rows[0];
    if (!v) throw new Error(`Không tìm thấy visit #${argv.visit}`);
    if (v.status !== 1) throw new Error(`Visit #${v.id} không IN_PROGRESS (status=${v.status}) — không đụng.`);
    await closeOne(v, argv.reason, argv.yes);
    if (!argv.yes) console.log('DRY-RUN: chưa ghi gì. Thêm --yes để đóng thật.');
}

const closeStaleCmd = {
    command: 'close-stale',
    desc: "Đóng TẤT CẢ visit IN_PROGRESS treo quá N giờ (outcome='auto_closed') — dry-run nếu thiếu --yes",
    builder: (yargs) => yargs
        .option('hours', { desc: 'Ngưỡng treo (giờ)', type: 'number', default: 12 })
        .option('reason', { desc: 'Lý do (ghi vào meta)', type: 'string', default: '64F: quét lượt bỏ quên' })
        .option('yes', { desc: 'Ghi thật (mặc định dry-run)', type: 'boolean', default: false }),
    handler: (argv) => { argv._handled = true; app._job = runCloseStale(argv); },
};

async function runCloseStale(argv) {
    const { rows } = await app.db.pool.query(
        `SELECT v.id, v.status, v.checkin_at, a.username, c.name AS customer_name
               FROM rt_visit v
               LEFT JOIN account a ON a.id = v.saleman
               LEFT JOIN wh_customer c ON c.id = v.customer
          WHERE v.status = 1 AND v.checkin_at < now() - ($1 || ' hours')::interval
          ORDER BY v.checkin_at`,
        [String(argv.hours)]
    );
    if (!rows.length) { console.log(`Không có visit IN_PROGRESS treo quá ${argv.hours}h.`); return; }
    let done = 0;
    for (const v of rows) { if (await closeOne(v, argv.reason, argv.yes)) done++; }
    console.log(argv.yes
        ? `Đã đóng ${done}/${rows.length} visit treo quá ${argv.hours}h.`
        : `DRY-RUN: ${rows.length} visit treo quá ${argv.hours}h ở trên. Thêm --yes để đóng thật.`);
}

async function init() {
    app.auth = new Auth(app, app.config.security);
    app.log = require('template-core/services/logger');
    app.log.init({ path: 'console', rotate: false, level: 'warn' });
    app.logger = app.log.getLogger('app');
    const db = new DB(app);
    await db.connect(app.config.database);
    app.db = db;

    // yargs 13: .argv KHÔNG await handler async → handler chỉ gán promise vào app._job,
    // init() await xong mới thoát (tránh exit sớm mất output).
    const argv = require('yargs')
        .command(listCmd)
        .command(cancelCmd)
        .command(closeCmd)
        .command(closeStaleCmd)
        .demandCommand(1)
        .help()
        .wrap(null)
        .argv;

    if (!argv._handled) console.log('Nothing processed');
    if (app._job) await app._job;
    process.exit(0);
}

init().catch((e) => { console.error(e); process.exit(1); });
