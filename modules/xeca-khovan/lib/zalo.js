/**
 * Nhóm Zalo vận hành (SPEC-zalo-bot-nhom, giai đoạn 1): bật xeca-khovan.zalo.enabled thì tin đang vào nhóm Telegram vận hành XECA
 * (mục tiêu 'xeca' của targetsFor; nhắc / cảnh báo quá hạn; chốt bảng kê; cảnh báo Quản trị) được gửi thêm vào MỘT nhóm Zalo,
 * cùng nội dung (chữ thường, không định dạng Markdown). Telegram và thông báo đẩy giữ nguyên.
 *
 * Mỗi tin Zalo là một job kv-notify riêng (adapter 'zalo') — lỗi Zalo chỉ gửi lại job Zalo, không gửi lặp Telegram.
 * Bot gói Basic chỉ có 3.000 tin/tháng. ops_events: 'basic' (MẶC ĐỊNH, chốt 22/12/2026) — chỉ yêu cầu mới / sửa từ BTCOM và xác nhận của
 * đối tác, mẫu tin riêng ngắn (lib/zalo-basic.js); 'important' — loại tin quan trọng, nội dung như Telegram; 'all' — như nhóm Telegram.
 * Mỗi tin gửi được
 * cộng vào kv_zalo_usage (theo tháng, giờ Việt Nam); Zalo báo hết hạn mức (429) thì cảnh báo Quản trị tối đa một lần mỗi ngày.
 */
const crypto = require('crypto');
const {readSetting, SETTING, DEFAULT_ID} = require('./providers');
const {S} = require('./state-machine');
const basic = require('./zalo-basic');

const SETTINGS = {
    ENABLED: 'xeca-khovan.zalo.enabled',
    GROUP: 'xeca-khovan.zalo.ops_group',
    EVENTS: 'xeca-khovan.zalo.ops_events',
};
const DAY_MS = 24 * 3600 * 1000;
const BASIC_MONTHLY_QUOTA = 3000; // bot.zaloplatforms.com, gói Basic (đọc 22/12/2026)

/**
 * Loại tin 'important' (quyết định 22/12/2026): đơn mới, đối tác từ chối, huỷ đơn, chênh lệch / báo thiếu, hàng hết hạn / hỏng,
 * trả về kho, nhắc và cảnh báo quá hạn, chốt bảng kê, cảnh báo Quản trị.
 */
const IMPORTANT_ACTIONS = new Set([
    'ingest', // đơn mới từ BTCOM (b2 / b14)
    'reject', // đối tác từ chối
    'source_cancel', 'pickup_empty', // huỷ đơn
    'report_pickup_diff', 'pickup_shortage', 'lilog_shortage_declined', 'lilog_adjusted', 'report_weight_diff', // chênh lệch / báo thiếu
    'return_to_warehouse', // trả về kho
    'sla', // nhắc và cảnh báo quá hạn
    'outbox_dead', // cảnh báo hệ thống: gửi Lilog thất bại, phải xử lý tay
]);
const IMPORTANT_STATUSES = new Set([S.REJECTED, S.CANCELLED, S.RETURNED]);
// Tin tổng hợp hằng ngày 12:00 (lib/zalo-daily.js, ycbs03.3) — có thiết lập bật / tắt riêng.
const DAILY_KIND = 'daily_summary';
// Tin dựng sẵn (không theo một lần đổi trạng thái): đều thuộc nhóm quan trọng.
const TEXT_KINDS = new Set(['escalate', 'ops_remind', 'statement', 'admin_alert', DAILY_KIND]);

function isImportant(n){
    if (!n) return false;
    if (n.zalo_kind) return TEXT_KINDS.has(n.zalo_kind);
    if (IMPORTANT_ACTIONS.has(n.action) || IMPORTANT_STATUSES.has(n.to_status)) return true;
    if (Number(n.diff) > 0) return true;
    return !!(n.flags && (n.flags.expired || n.flags.damaged));
}

const EVENTS = ['basic', 'important', 'all'];
const DEFAULT_EVENTS = 'basic';
/** Giá trị ops_events hợp lệ; lạ / trống -> 'basic'. */
function eventsOf(v){
    const x = String(v || '').trim().toLowerCase();
    return EVENTS.includes(x) ? x : DEFAULT_EVENTS;
}

/** Thiết lập nhóm Zalo; đọc lỗi (bảng / db giả) coi như tắt. */
async function config(db){
    const off = {enabled: false, group: null, events: DEFAULT_EVENTS};
    try {
        if (!db || !db.pool) return off;
        const [enabled, group, events] = await Promise.all([SETTINGS.ENABLED, SETTINGS.GROUP, SETTINGS.EVENTS].map(id => readSetting(db, id)));
        return {
            enabled: String(enabled || '').trim().toLowerCase() === 'true',
            group: group ? String(group).trim() || null : null,
            events: eventsOf(events),
        };
    } catch (e){
        return off;
    }
}

/**
 * Tin [n] có cần gửi vào nhóm Zalo theo thiết lập [cfg] không (chỉ những tin đang vào nhóm Telegram XECA).
 * 'basic': chỉ yêu cầu mới / sửa và xác nhận của đối tác — tin dựng sẵn (nhắc, bảng kê, cảnh báo) không gửi,
 * trừ tin tổng hợp hằng ngày (DAILY_KIND): đi qua ở mọi chế độ, bật / tắt bằng thiết lập riêng (lib/zalo-daily.js).
 */
function wants(cfg, n, targets){
    if (!cfg.enabled || !cfg.group) return false;
    if (n.zalo_kind === DAILY_KIND) return true;
    if (!n.zalo_kind && !(targets || []).includes('xeca')) return false;
    if (cfg.events === 'basic') return basic.isBasic(n);
    return cfg.events === 'all' || isImportant(n);
}

const VN_DAY = new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit'});
/** 'YYYY-MM-DD' giờ Việt Nam. */
function vnDay(now = new Date()){
    return VN_DAY.format(now);
}
/** Tháng đếm tin 'YYYY-MM' (giờ Việt Nam). Zalo chưa nói ngày đặt lại hạn mức — đếm theo tháng dương lịch. */
function monthKey(now = new Date()){
    return vnDay(now).slice(0, 7);
}

let warnedNoTable = false;
/** Cộng số tin gửi được / lỗi vào kv_zalo_usage của tháng. Bảng chưa tạo (42P01): ghi cảnh báo một lần, không chặn gửi. */
async function record(db, {sent = 0, failed = 0, error = null, quota = false} = {}, now = new Date()){
    if (!sent && !failed) return;
    try {
        await db.pool.query(
            `INSERT INTO kv_zalo_usage (id, month, sent, failed, last_error, last_error_at, quota_at, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5::text, CASE WHEN $5::text IS NULL THEN NULL ELSE NOW() END, CASE WHEN $6 THEN NOW() END, NOW(), NOW())
             ON CONFLICT (month) DO UPDATE SET sent = kv_zalo_usage.sent + EXCLUDED.sent, failed = kv_zalo_usage.failed + EXCLUDED.failed,
                 last_error = COALESCE(EXCLUDED.last_error, kv_zalo_usage.last_error),
                 last_error_at = COALESCE(EXCLUDED.last_error_at, kv_zalo_usage.last_error_at),
                 quota_at = COALESCE(EXCLUDED.quota_at, kv_zalo_usage.quota_at), updated_at = NOW()`,
            [crypto.randomUUID(), monthKey(now), sent, failed, error ? String(error).slice(0, 255) : null, !!quota]);
    } catch (e){
        if (e.code !== '42P01') throw e;
        if (!warnedNoTable && db.app) db.app.logger.warn('kv zalo: chưa có bảng kv_zalo_usage — chạy setup db --sync -M xeca-khovan để đếm tin');
        warnedNoTable = true;
    }
}

/** Số tin tháng [month] (mặc định tháng này). */
async function usage(db, month = monthKey()){
    try {
        const r = (await db.pool.query('SELECT month, sent, failed, last_error, last_error_at, quota_at FROM kv_zalo_usage WHERE month = $1',
            [month])).rows[0];
        return Object.assign({month, sent: 0, failed: 0, last_error: null, last_error_at: null, quota_at: null, table: true}, r || {});
    } catch (e){
        if (e.code !== '42P01') throw e;
        return {month, sent: 0, failed: 0, last_error: null, last_error_at: null, quota_at: null, table: false};
    }
}

/** Cảnh báo Quản trị (web + nhóm Telegram, KHÔNG vào nhóm Zalo) theo loại lỗi Zalo: 429 một lần mỗi ngày, 401 một lần mỗi giờ. */
async function alertFor(db, e, now = new Date()){
    const {alertAdmins} = require('./notifier');
    if (e.quota){
        const u = await usage(db, monthKey(now));
        return alertAdmins(db, {key: `zalo_quota_${vnDay(now)}`, everyMs: DAY_MS,
            text: `Bot Zalo đã hết hạn mức tin trong tháng (Zalo báo 429) — tin vào nhóm Zalo vận hành đang không gửi được tới khi Zalo ` +
                `đặt lại hạn mức. Đã gửi ${u.sent} tin trong tháng ${u.month}. Telegram và thông báo đẩy vẫn chạy bình thường.`},
        {zalo: false});
    }
    if (e.unauthorized){
        return alertAdmins(db, {key: 'zalo_unauthorized',
            text: 'Mã bot Zalo sai hoặc đã đặt lại (Zalo báo 401) — tin vào nhóm Zalo vận hành đang không gửi được. ' +
                'Cập nhật mã bot ở System → Service Providers (xeca-zalo-bot).'}, {zalo: false});
    }
    return null;
}

/**
 * Gửi [text] vào nhóm Zalo vận hành (đã kiểm loại tin ở nơi gọi).
 * Lỗi tạm thời (403 / 408 / 503 / mạng) khi chưa gửi được đoạn nào: ném lại để Bull gửi lại riêng job Zalo.
 * Lỗi khác, hoặc đã gửi được một phần tin dài: không ném (gửi lại sẽ lặp đoạn đã tới nhóm) — ghi log, đếm, cảnh báo nếu cần.
 * @param {{provider?: object, code?: string, kind?: string, force?: boolean}} [opts] force: gửi cả khi thiết lập đang tắt (nút Gửi tin thử)
 */
async function send(db, text, {provider, code, kind, force = false} = {}){
    const cfg = await config(db);
    if (!cfg.enabled && !force) return {skipped: 'disabled'};
    if (!cfg.group){
        db.app.logger.warn({code}, 'kv zalo: chưa đặt chat.id nhóm Zalo (xeca-khovan.zalo.ops_group)');
        return {skipped: 'no_group'};
    }
    const zbot = provider || (await bot(db)).bot;
    if (!zbot){
        db.app.logger.warn({code}, 'kv zalo: chưa có Service Provider xeca-zalo-bot');
        return {skipped: 'no_provider'};
    }
    try {
        const r = await zbot.send({channel_id: cfg.group, message: text});
        await record(db, {sent: r.sent});
        return {sent: r.sent, parts: r.parts, mode: r.mode};
    } catch (e){
        const sent = e.sent || 0;
        await record(db, {sent, failed: 1, error: e.message, quota: !!e.quota});
        db.app.logger.error({err: e.message, zalo_code: e.code, code, kind, sent}, 'kv zalo: gửi nhóm Zalo lỗi');
        await alertFor(db, e).catch(err => db.app.logger.error({err: err.message}, 'kv zalo: cảnh báo Quản trị lỗi'));
        if (e.retryable && !sent && !force) throw e;
        return {sent, failed: 1, error: e.message, zalo_code: e.code};
    }
}

const JOB_OPTS = {attempts: 3, backoff: {type: 'exponential', delay: 30000}, removeOnComplete: 100, removeOnFail: 100};

/** updated_at của bản ghi provider lúc nạp lần cuối, theo id — so với CSDL để biết mã bot / mode vừa đổi. */
const loadedAt = new Map();

/**
 * Bộ gửi Zalo hiện hành, luôn theo bản ghi mới nhất ở System → Service Providers.
 * Lõi giữ bộ gửi trong bộ nhớ và chỉ nạp lại khi nhận tin "model:change" qua Redis. Ghi thẳng CSDL, mất tin Redis
 * hay tiến trình không có Redis thì vẫn giữ bản cũ. Nên mỗi lần dùng, đọc updated_at của bản ghi: khác lần nạp trước
 * thì nạp lại. Lưu mã bot hoặc đổi mode có hiệu lực ngay, không cần khởi động lại.
 * @returns {Promise<{id: string, bot: object|null}>}
 */
async function bot(db){
    const id = (await readSetting(db, SETTING.ZALO)) || DEFAULT_ID[SETTING.ZALO];
    if (!db.hasModel || !db.hasModel('sys.service.provider')) return {id, bot: null};
    const row = (await db.pool.query('SELECT updated_at FROM sys_service_provider WHERE id = $1', [id])).rows[0];
    if (!row) return {id, bot: null};
    const stamp = row.updated_at ? new Date(row.updated_at).getTime() : 0;
    const fresh = loadedAt.get(id) !== stamp;
    const p = await db.getModel('sys.service.provider').get_provider(id, fresh);
    if (p && fresh) loadedAt.set(id, stamp);
    return {id, bot: p || null};
}

/**
 * Xếp một tin dựng sẵn (nhắc quá hạn, chốt bảng kê, cảnh báo Quản trị…) thành job kv-notify adapter 'zalo' riêng,
 * để lỗi Zalo không làm job gốc chạy lại (gửi lặp Telegram). Không có Redis: gửi ngay, nuốt lỗi.
 * Không bao giờ ném lỗi ra nơi gọi.
 * @param {{kind: string, code?: string, jobId?: string}} opts jobId cố định -> job gốc chạy lại không xếp trùng
 */
async function enqueueText(db, text, {kind, code, jobId} = {}){
    try {
        const cfg = await config(db);
        const n = {zalo_text: text, zalo_kind: kind, code};
        if (!wants(cfg, n)) return {skipped: cfg.enabled ? 'filtered' : 'disabled'};
        if (!db.redis || typeof db.createJob !== 'function'){
            return await send(db, text, {kind, code}).catch(e => ({error: e.message}));
        }
        const {Q} = require('./queues');
        await db.createJob(Q.NOTIFY, {adapter: 'zalo', n}, Object.assign(jobId ? {jobId} : {}, JOB_OPTS));
        return {queued: true};
    } catch (e){
        if (db.app) db.app.logger.error({err: e.message, kind, code}, 'kv zalo: xếp tin Zalo lỗi');
        return {error: e.message};
    }
}

module.exports = {SETTINGS, EVENTS, DEFAULT_EVENTS, eventsOf, BASIC_MONTHLY_QUOTA, IMPORTANT_ACTIONS, TEXT_KINDS, DAILY_KIND, JOB_OPTS, isImportant, config, wants, vnDay, monthKey,
    record, usage, alertFor, bot, send, enqueueText};
