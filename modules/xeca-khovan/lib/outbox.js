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
    // (resendDead; chưa có nút trên giao diện — đặc tả Gói H mục 9).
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

module.exports = {send, markDead, resendDead, WaitPrevious};
