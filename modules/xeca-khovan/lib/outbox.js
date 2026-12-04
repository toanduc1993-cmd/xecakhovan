/**
 * Gửi sự kiện outbox về Lilog BTCOM (ADR XK-0003, SPEC mục 5) qua provider 'xeca-lilog-btcom'
 * (sys.service.provider — cấu hình mã hoá trong DB, xem providers/lilog-btcom.js).
 *  - Gửi tuần tự theo (request, seq): còn sự kiện trước đó chưa gửi (pending/dead) -> hoãn (throw để Bull retry).
 *  - Chưa có bản ghi provider -> lỗi PROVIDER_NOT_CONFIGURED (retry rồi vào DLQ), KHÔNG âm thầm coi là đã gửi.
 *  - Lilog trả lỗi vĩnh viễn (e.permanent: 400 / 404 / 410) -> dead ngay, worker báo nhóm XECA (YCBS-03 Gói H).
 */
const {getProvider, SETTING} = require('./providers');

class WaitPrevious extends Error {
    constructor(){
        super('WAIT_PREVIOUS');
        this.code = 'WAIT_PREVIOUS';
    }
}

/**
 * @param {object} db
 * @param {string} outboxId
 * @param {object} [opts] {provider} — tiêm cho test
 */
async function send(db, outboxId, opts = {}){
    const rs = await db.pool.query('SELECT * FROM kv_outbox WHERE id = $1', [outboxId]);
    if (rs.rowCount === 0) return {skipped: 'not_found'};
    const row = rs.rows[0];
    if (row.status === 'sent') return {skipped: 'already_sent'};
    // YCBS-03 Gói H: dead (Lilog từ chối hẳn, hoặc quá 24 giờ) không tự gửi nữa — chỉ gửi lại khi đưa về pending bằng tay
    // (resendDead; nút "Gửi lại" trên chi tiết yêu cầu khi bật xeca-khovan.outbox.resend_button — YCBS-03 đợt 3, việc nhỏ).
    if (row.status === 'dead') return {skipped: 'dead'};

    const before = await db.pool.query(
        "SELECT 1 FROM kv_outbox WHERE request = $1 AND seq < $2 AND status NOT IN ('sent', 'logged') LIMIT 1", [row.request, row.seq]);
    if (before.rowCount > 0) throw new WaitPrevious();

    try {
        const provider = opts.provider || await getProvider(db, SETTING.LILOG);
        if (!provider){
            const e = new Error('PROVIDER_NOT_CONFIGURED: chưa có Service Provider gửi sự kiện về Lilog BTCOM');
            e.code = 'PROVIDER_NOT_CONFIGURED';
            throw e;
        }
        const r = await provider.send_event(row.payload);
        // mode 'log' không gửi đi: ghi 'logged' (không phải 'sent') để màn trao đổi thấy rõ chưa sang Lilog (SPEC-ycbs01 §13).
        const status = r && r.mode === 'log' ? 'logged' : 'sent';
        await db.pool.query(
            'UPDATE kv_outbox SET status = $2, attempts = attempts + 1, sent_at = NOW(), last_error = NULL, updated_at = NOW() WHERE id = $1',
            [outboxId, status]);
        return {sent: status === 'sent', status};
    } catch (e){
        // Lỗi vĩnh viễn (providers/lilog-btcom.js PERMANENT_HTTP — vd 404 không có vận đơn): dead ngay, không gửi lại suốt 24 giờ.
        await db.pool.query(
            `UPDATE kv_outbox SET attempts = attempts + 1, last_error = $2, status = CASE WHEN $3 THEN 'dead' ELSE status END,
                updated_at = NOW() WHERE id = $1`,
            [outboxId, String(e.message).slice(0, 1000), !!e.permanent]);
        throw e;
    }
}

/** Hết lượt retry -> dead (DLQ). */
async function markDead(db, outboxId, error){
    await db.pool.query(
        "UPDATE kv_outbox SET status = 'dead', last_error = $2, updated_at = NOW() WHERE id = $1 AND status = 'pending'",
        [outboxId, String(error || '').slice(0, 1000)]);
}

/** Gửi lại toàn bộ sự kiện dead của một yêu cầu, theo thứ tự seq. */
async function resendDead(db, requestId){
    const rs = await db.pool.query(
        "UPDATE kv_outbox SET status = 'pending', attempts = 0, updated_at = NOW() WHERE request = $1 AND status = 'dead' RETURNING id, seq",
        [requestId]);
    return rs.rows.sort((a, b) => a.seq - b.seq).map(r => r.id);
}

/**
 * YCBS-03 đợt 3, việc nhỏ (mục 19; đặc tả Gói H mục 9 để sau): nút "Gửi lại" sự kiện đã dừng trên chi tiết yêu cầu, cho người có quyền
 * kv_manage, chỉ khi bật thiết lập dưới đây (mặc định tắt: chi tiết, trang như cũ — gửi lại vẫn chỉ bằng câu lệnh).
 */
const RESEND_SETTING = 'xeca-khovan.outbox.resend_button';

async function resendOn(pool){
    const r = await pool.query('SELECT _value FROM res_setting WHERE id = $1', [RESEND_SETTING]);
    return r.rowCount > 0 && String(r.rows[0]._value).trim().toLowerCase() === 'true';
}

/** Sự kiện đã dừng của một yêu cầu (theo seq) — loại, số lần gửi, lỗi gần nhất, lúc dừng. Không trả nội dung sự kiện. */
async function deadOf(pool, requestId){
    return (await pool.query(
        `SELECT id, event_type, seq, attempts, last_error, created_at, updated_at FROM kv_outbox
         WHERE request = $1 AND status = 'dead' ORDER BY seq`, [requestId])).rows;
}

/**
 * Đưa các sự kiện đã dừng về chờ gửi và xếp lượt gửi ngay (gửi tuần tự theo seq — sự kiện sau chờ sự kiện trước, WAIT_PREVIOUS).
 * Ghi người bấm vào lỗi gần nhất (giữ tới khi gửi được — gửi được thì xoá như mọi lần gửi; nhật ký máy chủ "kv outbox resend dead" giữ người bấm). @returns {Promise<string[]>} id các sự kiện đã đưa lại.
 */
async function resendDeadNow(db, requestId, username, {enqueue = require('./queues').enqueueOutbox, now = Date.now()} = {}){
    const ids = await resendDead(db, requestId);
    if (!ids.length) return ids;
    await db.pool.query(`UPDATE kv_outbox SET last_error = LEFT(COALESCE(last_error, '') || $2, 1000) WHERE id = ANY($1::uuid[])`,
        [ids, ` [gửi lại bằng tay: ${String(username || '').slice(0, 60)} lúc ${new Date(now).toISOString()}]`]);
    for (const id of ids) await enqueue(db, id, `kv-outbox-${id}-resend-${now}`);
    return ids;
}

module.exports = {send, markDead, resendDead, resendOn, deadOf, resendDeadNow, RESEND_SETTING, WaitPrevious};
