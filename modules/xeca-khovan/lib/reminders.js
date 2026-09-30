/**
 * Nhắc lại / báo người dự phòng khi tài xế chưa xem việc (URD 8.2, SPEC §6.2). Chạy trong job trễ kv-remind.
 *  - remind   (5 phút):  chưa xem và trạng thái chưa đổi -> gửi lại push 1 lần ("Nhắc lại: ...").
 *  - escalate (15 phút): chưa xem và trạng thái chưa đổi -> nhóm Telegram vận hành + push tới tài khoản dự phòng
 *    (setting xeca-khovan.notify.backup.xeca | .3pl).
 * Idempotent: mỗi mốc ghi reminded_at / escalated_at, đã ghi thì bỏ qua (job chạy lại không gửi lặp).
 */
const {ROLE} = require('./state-machine');
const {getProvider, readSetting, SETTING} = require('./providers');
const {pushToParty, escapeMarkdown} = require('./notifier');

const BACKUP_SETTING = {[ROLE.DRV_HN]: 'xeca-khovan.notify.backup.xeca', [ROLE.DRV_SN]: 'xeca-khovan.notify.backup.3pl'};
const ROLE_TEXT = {[ROLE.DRV_HN]: 'tài xế XECA', [ROLE.DRV_SN]: 'tài xế Sao Nghệ'};

/** Danh sách username trong setting ("a, b" -> ['a','b']). */
function parseUsernames(v){
    return String(v || '').split(',').map(s => s.trim().toLowerCase()).filter(s => s && s !== '-');
}

/**
 * Có cần nhắc không: chưa xem, chưa làm mốc này, và yêu cầu còn ở đúng trạng thái lúc gửi.
 * @returns {string|null} lý do bỏ qua, null = cần nhắc
 */
function skipReason(notice, req, kind){
    if (!notice) return 'notice_missing';
    if (notice.seen_at) return 'seen';
    if (kind === 'remind' && notice.reminded_at) return 'already_reminded';
    if (kind === 'escalate' && notice.escalated_at) return 'already_escalated';
    if (!req) return 'request_missing';
    if (req.status !== notice.status_at_send) return 'status_changed';
    return null;
}

async function handleRemind(db, job, providers = {}){
    const {notice_id: id, kind} = job;
    const notice = (await db.pool.query('SELECT * FROM kv_notice WHERE id = $1', [id])).rows[0];
    const req = notice ? (await db.pool.query('SELECT id, code, status FROM kv_request WHERE id = $1', [notice.request])).rows[0] : null;
    const skip = skipReason(notice, req, kind);
    if (skip) return {skipped: skip};

    const fcm = providers.fcm || await getProvider(db, SETTING.FCM);
    if (kind === 'remind'){
        const r = fcm ? await pushToParty(db, fcm, req, notice.party_id, `Nhắc lại: ${notice.body}`) : {sent: 0};
        await db.pool.query('UPDATE kv_notice SET reminded_at = NOW(), updated_at = NOW() WHERE id = $1', [id]);
        return {reminded: true, sent: r.sent};
    }

    const driver = (await db.pool.query('SELECT name FROM res_party WHERE id = $1', [notice.party_id])).rows[0];
    const who = `${ROLE_TEXT[notice.role] || 'tài xế'} ${driver ? driver.name : '#' + notice.party_id}`;
    const text = `[XECA Kho vận] ${req.code}\nCHƯA XEM sau 15 phút: ${who}\n${notice.body}`;
    const out = {escalated: true, telegram: false, sent: 0};
    const chat = await readSetting(db, 'xeca-khovan.telegram.ops_group');
    const tg = chat ? (providers.telegram || await getProvider(db, SETTING.TELEGRAM)) : null;
    if (tg && chat){
        await tg.send({channel_id: chat, message: escapeMarkdown(text)});
        out.telegram = true;
    } else {
        db.app.logger.warn({code: req.code}, 'kv remind: chưa cấu hình Telegram vận hành — chỉ push người dự phòng');
    }
    const backups = parseUsernames(await readSetting(db, BACKUP_SETTING[notice.role]));
    if (fcm && backups.length){
        out.sent = (await pushToParty(db, fcm, req, null, `Chưa xem sau 15 phút: ${who} — ${notice.body}`, {usernames: backups})).sent;
    }
    await db.pool.query('UPDATE kv_notice SET escalated_at = NOW(), updated_at = NOW() WHERE id = $1', [id]);
    return out;
}

/** Tài xế mở chi tiết yêu cầu -> các thông báo chưa xem của party đó trên yêu cầu này là đã xem. */
async function markSeen(pool, requestId, partyId){
    if (!partyId) return 0;
    const rs = await pool.query('UPDATE kv_notice SET seen_at = NOW(), updated_at = NOW() WHERE request = $1 AND party_id = $2 AND seen_at IS NULL',
        [requestId, partyId]);
    return rs.rowCount;
}

module.exports = {handleRemind, markSeen, skipReason, parseUsernames, BACKUP_SETTING};
