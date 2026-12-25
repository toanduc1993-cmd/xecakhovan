/**
 * Worker module xeca-khovan: gửi outbox về Lilog BTCOM, gửi thông báo, quét SLA mỗi 5 phút.
 */
const {Q, enqueueOutbox} = require('./lib/queues');
const outbox = require('./lib/outbox');
const {notify, notifyOne} = require('./lib/notifier');
const {handleRemind, handleOpsRemind} = require('./lib/reminders');
const sla = require('./lib/sla');
const autoTransit = require('./lib/auto-transit');
const calendar = require('./lib/calendar');
const billing = require('./lib/billing');
const accounts = require('./lib/accounts');
const zaloDaily = require('./lib/zalo-daily');

const DEAD_AFTER_MS = 24 * 3600 * 1000; // YCBS-01 §11.1: tự gửi lại tối đa 24 giờ rồi báo nhóm XECA
const STATEMENT_REFRESH_MS = 2 * 60 * 1000; // YCBS-03 §3.3 mục 1: trong 5 phút

/**
 * Quét nhắc / cảnh báo (YCBS-01 §9.3). Mỗi (yêu cầu, quy tắc, mốc) gửi một lần: ghi kv_alert trước, chỉ gửi khi ghi mới.
 * Trước đây dấu ghi bằng jsonb_set(meta, '{sla,<status>}') không tạo được khoá cha "sla" -> cảnh báo lặp mỗi 5 phút.
 * Cảnh báo có request_id nên vào cả nhóm XECA và nhóm của kho (trước đây chỉ nhóm XECA).
 */
async function runSla(db, now = new Date(), send = notify){
    const holidays = await calendar.holidays(db.pool);
    const opts = {transitHours: await autoTransit.transitHours(db.pool, await autoTransit.isOn(db.pool))};
    const rs = await db.pool.query(
        `SELECT r.id, r.code, r.leg, r.status, r.meta, r.updated_at, r.shipped_at, r.shipped_report_no, r.pickup_time, r.sn_driver, r.source_code,
                CASE WHEN r.status = 'rejected' THEN (SELECT c.reason FROM kv_checkpoint c WHERE c.request = r.id AND c.to_status = 'rejected'
                    ORDER BY c.server_time DESC LIMIT 1) END AS reject_reason,
                EXISTS (SELECT 1 FROM kv_document d WHERE d.request = r.id AND d.kind = 'tokhai' AND d.status <> 'cancelled') AS has_tokhai,
                (SELECT COUNT(*) FROM kv_request_line l WHERE l.request = r.id AND l.missing_expiry) AS missing_expiry_lines
         FROM kv_request r WHERE r.status = ANY($1)`, [sla.SLA_STATUSES]);
    let count = 0;
    for (const req of rs.rows){
        for (const d of sla.evaluate(req, now, holidays, opts)){
            const ins = await db.pool.query(
                `INSERT INTO kv_alert (id, request, rule, milestone, sent_at, created_at, updated_at) VALUES ($1, $2, $3, $4, NOW(), NOW(), NOW())
                 ON CONFLICT (request, rule, milestone) DO NOTHING RETURNING id`,
                [require('crypto').randomUUID(), req.id, d.rule, d.milestone]);
            if (!ins.rowCount) continue;
            await send(db, {request_id: req.id, code: req.code, step: 0, action: 'sla', to_status: req.status, actor: 'system',
                sla: d.text, diff: 0, targets: d.targets, rule: d.rule, source_code: req.source_code || undefined, reason: req.reject_reason || undefined});
            count++;
        }
    }
    return count;
}

/**
 * Việc hằng ngày: tự khoá tài khoản (YCBS-01 §8.2), bảng kê tháng + chấp thuận quá hạn (§6.4).
 * Bảng kê: lập Nháp mọi kỳ trước còn thiếu theo giờ Việt Nam, không phụ thuộc hôm nay là ngày mấy (YCBS-03 §3.3 mục 2) —
 * monthlyJob tự làm mới bảng tổng hợp trước khi lập.
 */
async function runDaily(db, now = new Date()){
    const locked = await accounts.lockInactive(db, now);
    const statements = await billing.monthlyJob(db, now);
    return {locked, statements};
}

const ZALO_SUMMARY = 'zalo_summary';
/** Job của hàng đợi kv-daily: {kind: 'zalo_summary'} -> tin tổng hợp 12:00; còn lại (job 01:30, data rỗng) -> runDaily. */
async function runDailyJob(db, job, now = new Date()){
    if (job && job.data && job.data.kind === ZALO_SUMMARY) return zaloDaily.run(db, now);
    return runDaily(db, now);
}

/** Mỗi 2 phút: làm mới bảng tổng hợp không chặn người đọc, cập nhật bảng kê Tạm tính của tháng hiện tại (YCBS-03 §3.3 mục 1). */
async function runStatementRefresh(db, now = new Date()){
    return billing.refreshJob(db, now);
}

/**
 * Quét outbox: dòng 'pending' quá 2 phút mà không còn job (Redis bị xoá, tiến trình sập giữa chừng...)
 * được xếp lại. jobId theo "khung" 2 phút để không trùng job đang chờ nhưng vẫn gửi lại được khi job cũ
 * đã mất. send() idempotent (bỏ qua dòng đã sent) và giữ thứ tự (WAIT_PREVIOUS).
 */
async function sweepOutbox(db, enqueue = enqueueOutbox, now = Date.now()){
    const rs = await db.pool.query(
        "SELECT id FROM kv_outbox WHERE status = 'pending' AND updated_at < NOW() - interval '2 minutes' ORDER BY request, seq LIMIT 500");
    const bucket = Math.floor(now / 120000);
    for (const r of rs.rows){
        await enqueue(db, r.id, `kv-outbox-${r.id}-sweep-${bucket}`);
    }
    return rs.rows.length;
}

/**
 * Một lần gửi outbox lỗi. WAIT_PREVIOUS bỏ qua. Lỗi vĩnh viễn (err.permanent — Lilog trả 400 / 404 / 410, outbox.send đã ghi dead):
 * báo nhóm XECA ngay. Lỗi khác: quá 24 giờ kể từ khi phát sinh thì dead + báo (YCBS-01 §11.1).
 */
async function onOutboxFailed(db, job, err, {notify: send = notify, log} = {}){
    if (err && err.code === 'WAIT_PREVIOUS') return null;
    const row = (await db.pool.query('SELECT created_at, request, event_type FROM kv_outbox WHERE id = $1', [job.data.outbox_id])).rows[0];
    const permanent = !!(err && err.permanent);
    if (!row || (!permanent && Date.now() - new Date(row.created_at).getTime() < DEAD_AFTER_MS)) return null;
    if (!permanent) await outbox.markDead(db, job.data.outbox_id, err.message);
    if (log) log.error({outbox_id: job.data.outbox_id, err: err.message, permanent}, 'kv outbox dead');
    const req = row.request ? (await db.pool.query('SELECT code FROM kv_request WHERE id = $1', [row.request])).rows[0] : null;
    const sla = permanent
        ? `Lilog BTCOM từ chối "${row.event_type}", không gửi lại — xử lý tay: ${err.message}`
        : `Gửi "${row.event_type}" về Lilog BTCOM thất bại quá 24 giờ — xử lý tay: ${err.message}`;
    const n = {code: (req && req.code) || job.data.outbox_id, step: 0, action: 'outbox_dead', to_status: 'dead',
        actor: 'system', targets: ['xeca'], sla, diff: 0};
    await send(db, n).catch(() => {});
    return n;
}

function listen(db){
    if (!db.redis) return;
    const log = db.app.logger;

    const outboxQ = db.queue(Q.OUTBOX);
    outboxQ.process(async job => outbox.send(db, job.data.outbox_id));
    // Gửi lại (job retry + sweeper 2 phút) tối đa 24 giờ kể từ khi phát sinh; quá thì dead + báo nhóm XECA (YCBS-01 §11.1).
    // Trước đây sweeper xếp lại job mới cho dòng pending nên không bao giờ dead (số lần thử tăng mãi, không cảnh báo).
    outboxQ.on('failed', async (job, err) => {
        await onOutboxFailed(db, job, err, {notify, log});
    });

    const notifyQ = db.queue(Q.NOTIFY);
    // Job mới: {adapter, n} (1 kênh / job). Job cũ trong hàng đợi trước khi tách: payload là n.
    notifyQ.process(async job => (job.data && job.data.adapter ? notifyOne(db, job.data.adapter, job.data.n) : notify(db, job.data)));

    // Nhắc lại 5 phút / báo người dự phòng 15 phút (URD 8.2, SPEC §6.2); nhắc vận hành chưa đọc chuông web (SPEC §6.5).
    const remindQ = db.queue(Q.REMIND);
    remindQ.process(async job => (job.data.kind === 'ops_remind' ? handleOpsRemind(db, job.data) : handleRemind(db, job.data)));

    const slaQ = db.queue(Q.SLA);
    slaQ.process(async () => runSla(db));
    slaQ.add({}, {repeat: {every: 5 * 60 * 1000}, jobId: 'kv-sla-scan', removeOnComplete: 10, removeOnFail: 10})
        .catch(err => log.error({err: err.message}, 'kv sla schedule failed'));

    const sweepQ = db.queue(Q.OUTBOX_SWEEP);
    sweepQ.process(async () => sweepOutbox(db));
    sweepQ.add({}, {repeat: {every: 2 * 60 * 1000}, jobId: 'kv-outbox-sweep', removeOnComplete: 10, removeOnFail: 10})
        .catch(err => log.error({err: err.message}, 'kv outbox sweep schedule failed'));

    const dailyQ = db.queue(Q.DAILY);
    dailyQ.process(async job => runDailyJob(db, job));
    // 01:30 giờ Việt Nam mỗi ngày.
    dailyQ.add({}, {repeat: {cron: '30 1 * * *', tz: 'Asia/Ho_Chi_Minh'}, jobId: 'kv-daily', removeOnComplete: 10, removeOnFail: 10})
        .catch(err => log.error({err: err.message}, 'kv daily schedule failed'));
    // 12:00 giờ Việt Nam mỗi ngày: tin tổng hợp vào nhóm Zalo vận hành (lib/zalo-daily.js; tắt thì job chạy rồi bỏ qua).
    // Hai máy cùng add: Bull giữ một lịch lặp (cùng khoá jobId + cron); chỉ một tin mỗi ngày do zalo-daily giành quyền trong CSDL.
    dailyQ.add({kind: ZALO_SUMMARY}, zaloDaily.JOB_OPTS)
        .catch(err => log.error({err: err.message}, 'kv zalo daily summary schedule failed'));

    // Kỳ tạm tính: lượt vừa ghi ở b18 có trong bảng kê trong vòng 5 phút (YCBS-03 §3.3 mục 1). jobId cố định -> một bản chạy.
    const refreshQ = db.queue(Q.STATEMENT_REFRESH);
    refreshQ.process(async () => runStatementRefresh(db));
    refreshQ.add({}, {repeat: {every: STATEMENT_REFRESH_MS}, jobId: 'kv-statement-refresh', removeOnComplete: 10, removeOnFail: 10})
        .catch(err => log.error({err: err.message}, 'kv statement refresh schedule failed'));
}

module.exports = {listen, runSla, runDaily, runDailyJob, ZALO_SUMMARY, runStatementRefresh, sweepOutbox, onOutboxFailed, DEAD_AFTER_MS, STATEMENT_REFRESH_MS};
