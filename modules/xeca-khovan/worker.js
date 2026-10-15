/**
 * Worker module xeca-khovan: gửi outbox về Lilog BTCOM, gửi thông báo, quét SLA mỗi 5 phút.
 */
const {Q, OUTBOX_JOB_OPTS, enqueueOutbox} = require('./lib/queues');
const outbox = require('./lib/outbox');
const {notify, notifyOne} = require('./lib/notifier');
const {handleRemind, handleOpsRemind} = require('./lib/reminders');
const sla = require('./lib/sla');

const SLA_STATUSES = ['waiting_confirm', 'confirmed', 'awaiting_handover', 'in_transit', 'completed'];

async function runSla(db, now = new Date()){
    const rs = await db.pool.query(
        'SELECT id, code, leg, status, meta, updated_at FROM kv_request WHERE status = ANY($1)', [SLA_STATUSES]);
    let count = 0;
    for (const req of rs.rows){
        const due = sla.evaluate(req, now);
        for (const d of due){
            await notify(db, {code: req.code, step: 0, action: 'sla', to_status: req.status, actor: 'system', sla: d.text, diff: 0});
            // Ghi dấu đã cảnh báo (chỉ khoá meta.sla, không phải chuyển trạng thái).
            await db.pool.query(
                `UPDATE kv_request SET meta = jsonb_set(COALESCE(meta, '{}'::jsonb), ARRAY['sla', status],
                    COALESCE(meta->'sla'->status, '[]'::jsonb) || to_jsonb($2::text)) WHERE id = $1`,
                [req.id, d.rule]);
            count++;
        }
    }
    return count;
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

function listen(db){
    if (!db.redis) return;
    const log = db.app.logger;

    const outboxQ = db.queue(Q.OUTBOX);
    outboxQ.process(async job => outbox.send(db, job.data.outbox_id));
    outboxQ.on('failed', async (job, err) => {
        const max = (job.opts && job.opts.attempts) || OUTBOX_JOB_OPTS.attempts;
        if (job.attemptsMade >= max){
            await outbox.markDead(db, job.data.outbox_id, err.message);
            log.error({outbox_id: job.data.outbox_id, err: err.message}, 'kv outbox dead');
            await notify(db, {code: job.data.outbox_id, step: 0, action: 'outbox_dead', to_status: 'dead',
                actor: 'system', sla: `Gửi sự kiện về Lilog BTCOM thất bại: ${err.message}`, diff: 0}).catch(() => {});
        }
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
}

module.exports = {listen, runSla, sweepOutbox};
