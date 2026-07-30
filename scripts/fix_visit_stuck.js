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
        .demandCommand(1)
        .help()
        .wrap(null)
        .argv;

    if (!argv._handled) console.log('Nothing processed');
    if (app._job) await app._job;
    process.exit(0);
}

init().catch((e) => { console.error(e); process.exit(1); });
