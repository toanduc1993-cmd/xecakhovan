/**
 * Tên queue + hàm enqueue SAU COMMIT (CLAUDE.md: side-effect chỉ sau commit).
 */
const Q = {
    OUTBOX: 'kv-outbox',
    NOTIFY: 'kv-notify',
    REMIND: 'kv-remind',
    SLA: 'kv-sla',
    OUTBOX_SWEEP: 'kv-outbox-sweep',
    DAILY: 'kv-daily',
    // YCBS-03 gói B: làm mới bảng tổng hợp bảng kê + kỳ tạm tính mỗi 2 phút.
    STATEMENT_REFRESH: 'kv-statement-refresh',
};

const OUTBOX_JOB_OPTS = {
    attempts: 10,
    backoff: {type: 'exponential', delay: 60_000},
    removeOnComplete: 100,
    removeOnFail: false,
};

function enqueueOutbox(db, outboxId, jobId){
    if (!db.redis) return Promise.resolve();
    return db.createJob(Q.OUTBOX, {outbox_id: outboxId}, Object.assign({jobId: jobId || `kv-outbox-${outboxId}`}, OUTBOX_JOB_OPTS));
}

/** Mỗi kênh thông báo 1 job (ADR XK-0005): retry độc lập, không gửi lặp ở kênh đã thành công. */
// system: chuông thông báo trên web cho vận hành (SPEC §6.5). zalo: nhóm Zalo vận hành (SPEC-zalo-bot-nhom) — chỉ xếp khi đã bật.
const NOTIFY_ADAPTERS = ['telegram', 'fcm', 'system', 'zalo'];
async function enqueueNotify(db, data){
    if (!db.redis) return;
    const zalo = (await require('./zalo').config(db)).enabled;
    return Promise.all(NOTIFY_ADAPTERS.filter(a => a !== 'zalo' || zalo).map(adapter => db.createJob(Q.NOTIFY, {adapter, n: data},
        {attempts: 3, backoff: {type: 'exponential', delay: 30000}, removeOnComplete: 100, removeOnFail: 100})));
}

/** Job trễ nhắc lại (5 phút) / báo dự phòng (15 phút) cho 1 kv_notice — jobId cố định nên không xếp trùng (SPEC §6.2). */
const REMIND_DELAY_MS = {remind: 5 * 60 * 1000, escalate: 15 * 60 * 1000, ops_remind: 5 * 60 * 1000};
function enqueueRemind(db, noticeId, kind){
    if (!db.redis) return Promise.resolve();
    return db.createJob(Q.REMIND, {notice_id: noticeId, kind}, {delay: REMIND_DELAY_MS[kind], jobId: `kv-remind-${noticeId}-${kind}`,
        attempts: 3, backoff: {type: 'exponential', delay: 30000}, removeOnComplete: 100, removeOnFail: 100});
}

/**
 * Job trễ nhắc vận hành chưa đọc thông báo chuông web sau 5 phút (URD b2, SPEC §6.5).
 * @param {{request_id: string, status: string, kv_key: string}} data — jobId theo kv_key nên không xếp trùng
 */
function enqueueOpsRemind(db, data){
    if (!db.redis) return Promise.resolve();
    return db.createJob(Q.REMIND, Object.assign({kind: 'ops_remind'}, data), {delay: REMIND_DELAY_MS.ops_remind,
        jobId: `kv-ops-remind-${data.kv_key}`, attempts: 3, backoff: {type: 'exponential', delay: 30000}, removeOnComplete: 100, removeOnFail: 100});
}

module.exports = {Q, OUTBOX_JOB_OPTS, NOTIFY_ADAPTERS, REMIND_DELAY_MS, enqueueOutbox, enqueueNotify, enqueueRemind, enqueueOpsRemind};
