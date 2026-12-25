/**
 * Tin tổng hợp hằng ngày vào nhóm Zalo vận hành (ycbs03.3, anh Toàn chốt 25/12/2026): đúng 12:00 giờ Việt Nam, mọi ngày kể cả chủ nhật và
 * ngày lễ, MỘT tin "Đơn chưa xong" — bốn mục đếm theo trạng thái hiện tại (không giới hạn ngày tạo).
 *
 * Chạy trong hàng đợi hằng ngày có sẵn (kv-daily, job lặp {kind: 'zalo_summary'} — worker.js). Chính thức chạy 2 máy: Bull chỉ tạo một
 * job cho mỗi mốc lặp, nhưng để chắc chỉ một tin mỗi ngày kể cả khi khởi động lại / Bull gửi lại sau lỗi, máy nào gửi phải GIÀNH quyền
 * gửi của ngày trước bằng một câu UPDATE có điều kiện trên thiết lập xeca-khovan.zalo.daily_sent (không thêm bảng):
 *   '<ngày>:sending:<mã lượt>' -> '<ngày>:sent' (gửi được) | '<ngày>:failed' (chưa gửi được đoạn nào — lượt sau giành lại được).
 * Đang 'sending' (máy gửi dừng giữa chừng, không biết tin đã tới Zalo chưa) thì KHÔNG gửi lại: thà thiếu một tin còn hơn gửi lặp.
 * Cửa sổ gửi 11:55–12:30 (lịch vẫn 12:00; hai máy lệch đồng hồ vài giây — anh Toàn 25/12/2026). Quá 12:30 chưa gửi được thì bỏ, không gửi bù.
 *
 * Bật / tắt riêng (xeca-khovan.zalo.daily_summary, mặc định false) và cần cả "Gửi thông báo vào nhóm Zalo" (xeca-khovan.zalo.enabled).
 * Chế độ 'basic' vẫn cho loại tin này đi qua (lib/zalo.js wants). Không có họ tên, số điện thoại — chỉ mã đơn, số đơn, kg.
 */
const crypto = require('crypto');
const {S, LEG} = require('./state-machine');
const {readSetting} = require('./providers');
const zalo = require('./zalo');
const packs = require('./packs');
const {vnTime} = require('./zalo-basic');

const KIND = zalo.DAILY_KIND;
const SETTINGS = {
    ENABLED: 'xeca-khovan.zalo.daily_summary',
    SENT: 'xeca-khovan.zalo.daily_sent',
};
const CRON = '0 12 * * *';
const TZ = 'Asia/Ho_Chi_Minh';
// Giây trong ngày, giờ Việt Nam: 11:55:00 → 12:30:00. Lịch chạy 12:00; mở sớm 5 phút vì đồng hồ hai máy lệch vài giây (job chạy lúc
// 11:59:59 trước đây bị bỏ cả ngày).
const WINDOW = {from: 11 * 3600 + 55 * 60, to: 12 * 3600 + 30 * 60};
const MAX_CODES = 10;
// Bull: gửi lại sau lỗi tạm thời (Zalo 403 / 408 / 503 / mạng) — 3 phút một lần, vẫn trong cửa sổ 11:55–12:30.
const JOB_OPTS = {repeat: {cron: CRON, tz: TZ}, jobId: 'kv-zalo-daily-summary', attempts: 4, backoff: {type: 'fixed', delay: 3 * 60 * 1000},
    removeOnComplete: 10, removeOnFail: 10};

/** Bốn mục (yêu cầu của anh Toàn 25/12/2026); {p} = tên đối tác của kho trung chuyển. */
const SECTIONS = [
    {leg: LEG.HN_TO_SN, statuses: [S.CONFIRMED, S.SCHEDULED, S.HN_ASSIGNED, S.HN_ACCEPTED, S.PICKED_UP], label: () => 'XECA chưa giao ra bến',
        // Đơn đối tác đã xác nhận, chưa hẹn giờ nhận (b4).
        note: (rows, p) => {
            const n = rows.filter(r => r.status === S.CONFIRMED).length;
            return n ? `(${n} đơn chờ ${p} hẹn giờ)` : null;
        }},
    {leg: LEG.HN_TO_SN, statuses: [S.AWAITING_HANDOVER], label: p => `${p} chưa nhận tại bến`},
    {leg: LEG.HN_TO_SN, statuses: [S.HANDED_OVER, S.IN_TRANSIT, S.AWAITING_STOCK_IN], label: () => 'Đã nhận ở bến, chưa nhập kho'},
    {leg: LEG.SN_TO_POST, statuses: [S.WAITING_CONFIRM, S.CONFIRMED, S.ASSIGNED, S.SHIPPED], label: () => 'Chưa giao bưu điện'},
];
/**
 * Dòng cuối "Khác" (chỉ khi có): chặng 1 chờ đối tác xác nhận / bị từ chối tại bến; đối tác từ chối yêu cầu ở CẢ HAI chặng (chờ BTCOM
 * gửi lại hoặc huỷ — anh Toàn 25/12/2026).
 */
const OTHER = {leg: LEG.HN_TO_SN, waiting: S.WAITING_CONFIRM, refused: S.HANDOVER_REFUSED, rejected: S.REJECTED};
/**
 * Trạng thái CHƯA kết thúc nhưng để ngoài tin (anh Toàn 25/12/2026): chặng 2 delivered (chờ biên bản), completed (chờ nhận 02 liên).
 * Kiểm thử đối chiếu với state-machine.js.
 */
const NOT_COUNTED = {[LEG.SN_TO_POST]: [S.DELIVERED, S.COMPLETED]};

const VN_PARTS = new Intl.DateTimeFormat('en-GB', {timeZone: TZ, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'});
/** Số giây từ 00:00 giờ Việt Nam. */
function vnSeconds(now = new Date()){
    const p = Object.fromEntries(VN_PARTS.formatToParts(now).map(x => [x.type, x.value]));
    return Number(p.hour) * 3600 + Number(p.minute) * 60 + Number(p.second);
}
const inWindow = (now = new Date()) => {
    const s = vnSeconds(now);
    return s >= WINDOW.from && s <= WINDOW.to;
};

const leg1 = SECTIONS.filter(s => s.leg === LEG.HN_TO_SN).flatMap(s => s.statuses).concat([OTHER.waiting, OTHER.refused, OTHER.rejected]);
const leg2 = SECTIONS.filter(s => s.leg === LEG.SN_TO_POST).flatMap(s => s.statuses).concat([OTHER.rejected]);

/** Đơn đang ở các trạng thái được đếm (cũ → mới) + tên đối tác của các kho trung chuyển đang hoạt động. */
async function load(db){
    const rows = (await db.pool.query(
        `SELECT r.code, r.leg, r.status, r.total_weight, r.created_at, h.partner
         FROM kv_request r LEFT JOIN kv_hub h ON h.id = r.hub
         WHERE (r.leg = 1 AND r.status = ANY($1::text[])) OR (r.leg = 2 AND r.status = ANY($2::text[]))
         ORDER BY r.created_at, r.code`, [leg1, leg2])).rows;
    const hubs = (await db.pool.query(
        "SELECT DISTINCT partner FROM kv_hub WHERE active AND COALESCE(TRIM(partner), '') <> '' ORDER BY partner")).rows;
    return {rows, partners: hubs.map(h => String(h.partner).trim())};
}

/** Tên đối tác: theo kho trung chuyển đang hoạt động (nhiều đối tác: "A / B"); không có thì theo đơn; không nữa thì "Đối tác". */
function partnerOf(partners, rows){
    const names = partners.length ? partners
        : [...new Set(rows.map(r => String(r.partner || '').trim()).filter(Boolean))].sort();
    return names.length ? names.join(' / ') : 'Đối tác';
}

const tail = code => String(code || '').slice(-5);
const kg = rows => packs.fmt(rows.reduce((t, r) => t + Number(r.total_weight || 0), 0)) || '0';

/** Danh sách mã: 5 số cuối, cũ → mới, tối đa 10 mã rồi "và N đơn khác". */
function codesLine(rows){
    const shown = rows.slice(0, MAX_CODES).map(r => tail(r.code)).join(', ');
    return rows.length > MAX_CODES ? `${shown} và ${rows.length - MAX_CODES} đơn khác` : shown;
}

/**
 * Nội dung tin từ dữ liệu đã nạp. [rows] phải theo thứ tự cũ → mới.
 * @param {{rows: object[], partners: string[]}} data
 * @param {Date} now
 * @param {{test?: boolean}} [opts] test: thêm "(tin thử)" sau giờ — nút "Gửi thử tin tổng hợp"
 */
function summaryText({rows, partners}, now = new Date(), {test = false} = {}){
    const p = partnerOf(partners || [], rows);
    const out = [`[XECA] Đơn chưa xong lúc ${vnTime(now)}${test ? ' (tin thử)' : ''}`];
    const parts = SECTIONS.map(s => rows.filter(r => Number(r.leg) === s.leg && s.statuses.includes(r.status)));
    if (parts.every(x => !x.length)){
        out.push('Không còn đơn tồn');
    } else {
        SECTIONS.forEach((s, i) => {
            const rs = parts[i];
            if (!rs.length){
                out.push(`${i + 1}. ${s.label(p)}: 0 đơn`);
                return;
            }
            out.push(`${i + 1}. ${s.label(p)}: ${rs.length} đơn · ${kg(rs)} kg`);
            const note = s.note && s.note(rs, p);
            if (note) out.push(`   ${note}`);
            out.push(`   ${codesLine(rs)}`);
        });
    }
    const of = st => rows.filter(r => Number(r.leg) === OTHER.leg && r.status === st).length;
    const waiting = of(OTHER.waiting);
    const refused = of(OTHER.refused);
    const rejected = rows.filter(r => r.status === OTHER.rejected).length; // cả hai chặng
    if (waiting || refused || rejected){
        const bits = [];
        if (waiting) bits.push(`${waiting} đơn chờ ${p} xác nhận`);
        if (refused) bits.push(`${refused} đơn bị từ chối tại bến`);
        if (rejected) bits.push(`${rejected} đơn bị từ chối, chờ BTCOM xử lý`);
        out.push(`Khác: ${bits.join(', ')}`);
    }
    return out.join('\n');
}

async function buildText(db, now = new Date(), opts = {}){
    return summaryText(await load(db), now, opts);
}

/** Bật riêng tin tổng hợp (mặc định tắt). */
async function isOn(db){
    return String((await readSetting(db, SETTINGS.ENABLED)) || '').trim().toLowerCase() === 'true';
}

/**
 * Giành quyền gửi của ngày [day]: một câu UPDATE — hai máy cùng chạy thì chỉ một máy đổi được dòng (Postgres khoá dòng, máy sau đọc lại
 * điều kiện trên bản mới). Giành được khi thiết lập chưa phải của ngày này, hoặc lượt trước của ngày này chưa gửi được ('failed').
 */
async function claim(db, day, token){
    const rs = await db.pool.query(
        `UPDATE res_setting SET _value = $2, updated_at = NOW()
         WHERE id = $1 AND (_value NOT LIKE $3 OR _value = $4) RETURNING id`,
        [SETTINGS.SENT, `${day}:sending:${token}`, `${day}:%`, `${day}:failed`]);
    return rs.rowCount === 1;
}

/** Ghi kết quả lượt [token] ('sent' | 'failed') — chỉ khi dòng vẫn là của lượt này. */
async function mark(db, day, token, state){
    await db.pool.query('UPDATE res_setting SET _value = $2, updated_at = NOW() WHERE id = $1 AND _value = $3',
        [SETTINGS.SENT, `${day}:${state}`, `${day}:sending:${token}`]);
}

/**
 * Job 12:00 (kv-daily, kind 'zalo_summary'). Không gửi khi: tắt (riêng hoặc cả nhóm Zalo), chưa có chat.id, ngoài 11:55–12:30,
 * ngày này đã có lượt gửi / đang gửi. Lỗi tạm thời khi chưa gửi được đoạn nào: trả quyền ('failed') rồi ném lại để Bull gửi lại.
 * @param {{provider?: object}} [opts] provider: bộ gửi Zalo (kiểm thử); mặc định theo System → Service Providers
 */
async function run(db, now = new Date(), {provider} = {}){
    const cfg = await zalo.config(db);
    if (!cfg.enabled || !(await isOn(db))) return {skipped: 'disabled'};
    if (!cfg.group) return {skipped: 'no_group'};
    if (!zalo.wants(cfg, {zalo_kind: KIND, zalo_text: '-'})) return {skipped: 'filtered'};
    const day = zalo.vnDay(now);
    if (!inWindow(now)) return {skipped: 'outside_window', day};
    const token = crypto.randomUUID();
    if (!(await claim(db, day, token))){
        const v = await readSetting(db, SETTINGS.SENT);
        if (v == null && !(await db.pool.query('SELECT 1 FROM res_setting WHERE id = $1', [SETTINGS.SENT])).rowCount){
            db.app.logger.warn(`kv zalo: chưa có thiết lập ${SETTINGS.SENT} — khởi động lại máy chủ để module tạo thiết lập`);
            return {skipped: 'no_setting', day};
        }
        return {skipped: 'already', day, state: v};
    }
    let r;
    try {
        r = await zalo.send(db, await buildText(db, now), {provider, kind: KIND, code: day});
    } catch (e){
        await mark(db, day, token, 'failed');
        throw e;
    }
    // Đã tới nhóm (cả một phần tin dài) hoặc provider mode=log -> 'sent'; không gửi được đoạn nào (bị bỏ qua, lỗi không gửi lại) -> trả quyền.
    const state = r && (r.sent > 0 || r.mode === 'log') ? 'sent' : 'failed';
    await mark(db, day, token, state);
    return Object.assign({day, state}, r);
}

module.exports = {KIND, SETTINGS, CRON, TZ, WINDOW, JOB_OPTS, SECTIONS, OTHER, NOT_COUNTED, MAX_CODES,
    vnSeconds, inWindow, load, partnerOf, codesLine, summaryText, buildText, isOn, claim, mark, run};
