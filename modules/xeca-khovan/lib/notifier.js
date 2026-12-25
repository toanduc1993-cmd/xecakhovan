/**
 * Thông báo (ADR XK-0005): nhóm Telegram vận hành (provider 'telegram' của Lilog) + đẩy trên app tài xế
 * (provider 'xeca-fcm', SPEC §6.1) + nhóm Zalo vận hành khi bật (provider 'xeca-zalo-bot', SPEC-zalo-bot-nhom). Mỗi adapter là 1 job kv-notify riêng (queues.enqueueNotify) — lỗi tạm thời
 * chỉ retry đúng adapter đó, không gửi lặp ở kênh đã thành công.
 * Không đưa PII vào nội dung (chỉ mã yêu cầu, bước, trạng thái, người thao tác).
 */
const {statusText, S, LEG, ROLE, ACTIONS, availableActions} = require('./state-machine');
const crypto = require('crypto');
const {getProvider, readSetting, SETTING} = require('./providers');
const queues = require('./queues');
const access = require('./access');
const auth = require('../auth');
const {hubsOfParty} = require('./hubs');
const zalo = require('./zalo');

const STEP_TEXT = {
    1: 'BTCOM sửa đơn', 2: 'Đơn giao kho mới từ BTCOM', 3: 'Đối tác xác nhận/từ chối', 4: 'Tài xế đối tác chốt lịch',
    5: 'XECA phân công tài xế XECA', 6: 'Tài xế XECA nhận việc', 7: 'Tài xế XECA nhận hàng tại kho tổng', 8: 'Yêu cầu bàn giao tại bến',
    9: 'Bàn giao tại bến', 10: 'Bắt đầu vận chuyển về kho', 11: 'Yêu cầu nhập kho', 12: 'Đã nhập kho trung chuyển',
    14: 'Lệnh giao bưu điện mới', 15: 'Xác nhận lệnh giao', 16: 'Gán chuyến giao', 17: 'Xuất kho giao bưu điện',
    18: 'Giao bưu điện', 19: 'Hoàn tất giao', 20: 'Đã nhận 02 liên',
};
// Thao tác không đổi trạng thái / hệ thống — nhãn riêng (YCBS-01).
const ACTION_TEXT = {
    lilog_shipped: 'Kho tổng đã xuất phiếu chuyển kho — đã cấp tờ khai điện tử', lilog_adjusted: 'Kho tổng điều chỉnh xuất kho — đã cấp lại tờ khai điện tử, bản in cũ (nếu có) hết giá trị',
    lilog_lot_updated: 'BTCOM sửa lô / hạn dùng', report_pickup_diff: 'Tài xế XECA báo chênh lệch tại kho tổng — thủ kho điều chỉnh trên Lilog',
    // YCBS-03 Gói J
    pickup_shortage: 'Tài xế XECA báo thiếu tại kho tổng — đã gửi Lilog, chờ cập nhật số xuất kho',
    pickup_empty: 'Tài xế XECA báo không có hàng nào của đơn — huỷ đơn theo luồng huỷ hiện có (BTCOM huỷ vận đơn trên Lilog)',
    lilog_shortage_declined: 'Thủ kho kho tổng không đồng ý số tài xế báo thiếu — hai bên đếm lại, tài xế nhận hàng hoặc báo thiếu lại',
    delivery_failed: 'Giao không được — chờ giao lại', return_to_warehouse: 'Trả về kho — BTCOM quyết định trên Lilog trong 02 ngày làm việc',
    report_weight_diff: 'Đối tác báo lệch khối lượng cân mẫu', source_update: 'BTCOM sửa đơn — đối tác xác nhận lại', source_cancel: 'BTCOM huỷ đơn',
    print_px: 'Đã in phiếu xuất kho 03 liên', receive_px: 'Tài xế đã nhận phiếu xuất kho', receive_copy3: 'XECA đã nhận liên 3',
    set_receiver: 'Cập nhật người nhận tại bến', add_note: 'Ghi chú của Vận hành XECA',
};

/**
 * Nhóm Telegram nhận tin (YCBS-01 §9.1): xeca = nhóm XECA (mọi đơn), hub = nhóm của kho trung chuyển, btcom = nhóm chủ hàng
 * (chênh lệch b7, nhập kho b13, hết hạn, thiếu hạn dùng, hàng trả về kho). Cảnh báo SLA truyền targets riêng.
 */
// reject: đối tác từ chối đơn — báo ngay nhóm BTCOM (YCBS-03 Gói H, quyết định 6).
const BTCOM_ACTIONS = ['report_pickup_diff', 'lilog_adjusted', 'stock_in', 'return_to_warehouse', 'report_weight_diff', 'reject',
    // YCBS-03 Gói J
    'pickup_shortage', 'pickup_empty', 'lilog_shortage_declined'];
function targetsFor(n){
    if (Array.isArray(n.targets) && n.targets.length) return n.targets;
    const out = ['xeca', 'hub'];
    const flagged = n.flags && (n.flags.expired || n.flags.damaged || n.flags.missing_expiry);
    if (BTCOM_ACTIONS.includes(n.action) || flagged || n.to_status === S.RETURNED) out.push('btcom');
    return out;
}

const TIME_FMT = new Intl.DateTimeFormat('vi-VN', {timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit',
    day: '2-digit', month: '2-digit', year: 'numeric', hour12: false});
/** "09:00 16/10/2026" theo giờ Việt Nam. */
function fmtTime(ts){
    if (!ts) return '';
    const p = Object.fromEntries(TIME_FMT.formatToParts(new Date(ts)).map(x => [x.type, x.value]));
    return `${p.hour}:${p.minute} ${p.day}/${p.month}/${p.year}`;
}

// Bước chốt ngày giờ: b4 tài xế đối tác chốt giờ nhận tại bến, b5 vận hành XECA đặt giờ tài xế XECA có mặt (SPEC §6).
const SCHEDULE_STEPS = [4, 5];
/** Dòng lịch hẹn của yêu cầu: giờ nhận tại bến (b4), giờ tài xế XECA có mặt (b5). */
function scheduleLines(req){
    if (!req) return [];
    const out = [];
    if (req.pickup_time) out.push(`Nhận tại bến: ${fmtTime(req.pickup_time)}`);
    if (req.hn_arrive_time) out.push(`Tài xế XECA có mặt tại bến: ${fmtTime(req.hn_arrive_time)}`);
    return out;
}

/**
 * @param {object} [hub] {partner, name} kho trung chuyển của yêu cầu — ghi rõ đối tác (nhiều đối tác, ADR XK-0006).
 * @param {object} [sched] {pickup_time, hn_arrive_time} — ghi ở bước chốt ngày giờ (b4, b5).
 */
function formatMessage(n, hub, sched){
    const what = ACTION_TEXT[n.action] || STEP_TEXT[n.step] || n.action;
    const lines = [
        `[XECA Kho vận] ${n.code}`,
        `${what} — ${statusText(n.to_status, hub && hub.partner)}`,
    ];
    if (hub) lines.push(`Kho: ${[hub.partner, hub.name].filter(Boolean).join(' · ')}`);
    // Đối tác từ chối / nhắc đơn bị từ chối (YCBS-03 Gói H): mã vận đơn Lilog + lý do để BTCOM tìm và xử lý trên Lilog.
    if (n.action === 'reject' || n.action === 'lilog_shortage_declined' || n.rule === 'rejected_daily'){
        if (n.source_code) lines.push(`Vận đơn Lilog: ${n.source_code}`);
        lines.push(`Lý do: ${n.reason || '(không ghi)'}`);
    }
    if (SCHEDULE_STEPS.includes(n.step)) lines.push(...scheduleLines(sched));
    // Bản "luồng đúng tròn": cảnh báo khi nhận báo xuất kho (dòng nhận theo mã sản phẩm, tờ khai điện tử thiếu thông tin).
    if ((n.action === 'lilog_shipped' || n.action === 'lilog_adjusted') && n.reason) lines.push(`CẢNH BÁO: ${n.reason}`);
    lines.push(`Người thực hiện: ${n.actor}`);
    if (n.diff > 0) lines.push(`CẢNH BÁO: ${n.diff} dòng chênh lệch số lượng`);
    if (n.flags && n.flags.expired) lines.push(`CẢNH BÁO: ${n.flags.expired} dòng hết hạn — không nhập kho, hàng để riêng chờ BTCOM xử lý`);
    if (n.flags && n.flags.damaged) lines.push(`CẢNH BÁO: ${n.flags.damaged} dòng hỏng — không nhập kho, có biên bản`);
    if (n.flags && n.flags.missing_expiry) lines.push(`Lưu ý: ${n.flags.missing_expiry} dòng thiếu hạn sử dụng — BTCOM bổ sung trên Lilog`);
    if (n.sla) lines.push(n.action === 'sla' ? n.sla : `SLA: ${n.sla}`);
    return lines.join('\n');
}

/** Tên thao tác của tài xế — khớp nhãn trên app (SPEC app §4.4). */
const DRIVER_ACTION_TEXT = {
    schedule: 'Chốt lịch nhận hàng tại bến', accept_hn: 'Nhận việc', pick_up: 'Nhận hàng tại kho tổng',
    request_handover: 'Yêu cầu bàn giao tại bến', receive_handover: 'Nhận hàng tại bến',
    start_transit: 'Bắt đầu vận chuyển về kho', request_stock_in: 'Yêu cầu nhập kho trung chuyển',
    receive_px: 'Nhận phiếu xuất kho 03 liên', ship: 'Xác nhận xuất kho', deliver: 'Giao cho bưu điện', complete: 'Hoàn tất giao',
};
const STOP_TEXT = {[S.CANCELLED]: 'Yêu cầu đã huỷ — dừng thực hiện', [S.REJECTED]: 'Đối tác từ chối yêu cầu — dừng thực hiện'};

/**
 * Ai nhận push và nội dung (SPEC §6.1): tài xế có việc cần làm tiếp; huỷ/từ chối thì mọi tài xế đang được gán.
 * @param {{leg, status, hn_driver, sn_driver}} req trạng thái SAU khi chuyển
 * @param {number|null} tripDriver tài xế chuyến (chặng 2)
 * @returns {{party: number, body: string, role?: string, action?: string}[]} có action = việc cần làm (được nhắc, §6.2)
 */
function planPush(req, tripDriver){
    const parties = {
        [ROLE.DRV_HN]: req.hn_driver || null,
        [ROLE.DRV_SN]: req.leg === LEG.HN_TO_SN ? (req.sn_driver || null) : (tripDriver || null),
    };
    const out = [];
    const seen = new Set();
    const add = (party, body, role, action) => {
        if (!party || seen.has(party)) return;
        seen.add(party);
        out.push(action ? {party, body, role, action} : {party, body});
    };
    if (STOP_TEXT[req.status]){
        for (const party of Object.values(parties)) add(party, STOP_TEXT[req.status]);
        return out;
    }
    for (const [role, party] of Object.entries(parties)){
        const next = availableActions(req, [role]).find(a => DRIVER_ACTION_TEXT[a]);
        if (!next) continue;
        // Tài xế XECA nhận việc / nhận hàng: kèm giờ có mặt tại bến (b5) và giờ đối tác nhận (b4).
        const when = ['accept_hn', 'pick_up'].includes(next) ? scheduleLines(req).join(' · ') : '';
        add(party, `Cần làm: ${DRIVER_ACTION_TEXT[next]}${when ? ` — ${when}` : ''}`, role, next);
    }
    return out;
}

/**
 * Việc CHÍNH của vận hành ở trạng thái hiện tại (SPEC §6.5) — thao tác phụ (đổi tài xế, gỡ chuyến, đề xuất đổi lô) không báo.
 * @returns {{name: string, text: string, perm: string}[]}
 */
const OPS_TASK_TEXT = {
    confirm: 'Xác nhận', reject: 'Từ chối', assign_hn: 'Phân công tài xế XECA', stock_in: 'Nhập kho trung chuyển',
    assign_trip: 'Gắn chuyến giao', print_px: 'In phiếu xuất kho 03 liên', archive: 'Nhận 02 liên', receive_copy3: 'Nhận liên 3',
};
function opsTasks(req){
    const defs = Object.values(ACTIONS);
    return availableActions(req, [ROLE.OPS3, ROLE.OPSX])
        .filter(name => OPS_TASK_TEXT[name])
        .map(name => {
            const def = defs.find(d => d.leg === req.leg && d.name === name);
            return {name, text: OPS_TASK_TEXT[name], perm: auth.stepPermId(def)};
        });
}

/**
 * Tài khoản đang hoạt động có (qua role) một trong [perms] VÀ thấy được [req] theo phạm vi (§2c, §8b.2).
 * Không tính quyền admin ngầm định — admin chỉ nhận khi role của họ cấp quyền đó.
 * @returns {{id, username, party_id}[]}
 */
async function opsRecipients(db, req, perms){
    const rows = (await db.pool.query(
        `SELECT a.id, a.username, a.party_id, string_agg(COALESCE(r.granted, ''), ',') AS granted
         FROM account a JOIN account_role ar ON ar.user_id = a.id JOIN role r ON r.id = ar.role_id
         WHERE a.active GROUP BY a.id, a.username, a.party_id`)).rows;
    const out = [];
    for (const a of rows){
        const granted = new Set(a.granted.split(',').map(g => g.trim()).filter(Boolean));
        if (!perms.some(p => granted.has(p))) continue;
        const can = p => granted.has(p);
        const party = a.party_id;
        const [owners, hubs] = party ? await Promise.all([
            db.pool.query('SELECT storer FROM wh_storer_user WHERE party = $1', [party]).then(r => r.rows.map(x => x.storer)),
            hubsOfParty(db.pool, party),
        ]) : [[], []];
        const scope = access.buildScope({party_id: party}, can, owners, [], hubs);
        if (access.inScope(scope, req)) out.push({id: a.id, username: a.username, party_id: party});
    }
    return out;
}

/** XECA ops nhận cảnh báo khi không có ai nhận việc: có kv_view_all qua role, không gán hub. */
async function xecaOps(db){
    const rows = (await db.pool.query(
        `SELECT DISTINCT a.id, a.party_id FROM account a JOIN account_role ar ON ar.user_id = a.id JOIN role r ON r.id = ar.role_id
         WHERE a.active AND (',' || replace(COALESCE(r.granted, ''), ' ', '') || ',') LIKE $1`, [`%,${auth.VIEW_ALL.id},%`])).rows;
    const out = [];
    for (const a of rows){
        if (!(await hubsOfParty(db.pool, a.party_id)).length) out.push(a);
    }
    return out;
}

/** Các nhóm nhận tin: nhóm vận hành XECA + nhóm của kho trung chuyển; bỏ rỗng / "-" / trùng. */
function telegramChats(...chats){
    return [...new Set(chats.map(c => (c == null ? '' : String(c).trim())).filter(c => c && c !== '-'))];
}

/** Nhóm Telegram của chủ hàng (kv_owner.telegram_chat) — bảng chưa có (42P01) thì không có. */
async function ownerChat(db, requestId){
    if (!requestId) return null;
    try {
        const r = (await db.pool.query(
            'SELECT o.telegram_chat FROM kv_request r JOIN kv_owner o ON o.owner = r.owner WHERE r.id = $1', [requestId])).rows[0];
        return r ? r.telegram_chat : null;
    } catch (e){
        if (e.code === '42P01') return null;
        throw e;
    }
}

/** Kho trung chuyển của yêu cầu {name, partner, telegram_chat}. Cột telegram_chat chưa sync (42703) thì bỏ qua cột đó. */
async function hubOfRequest(db, requestId){
    if (!requestId) return null;
    const sql = cols => `SELECT ${cols} FROM kv_request r JOIN kv_hub h ON h.id = r.hub WHERE r.id = $1`;
    try {
        return (await db.pool.query(sql('h.name, h.partner, h.telegram_chat'), [requestId])).rows[0] || null;
    } catch (e){
        if (e.code !== '42703') throw e;
        return (await db.pool.query(sql('h.name, h.partner'), [requestId])).rows[0] || null;
    }
}

// Telegram provider mặc định parse_mode=Markdown -> escape ký tự đặc biệt (username có dấu _).
function escapeMarkdown(text){
    return String(text).replace(/([_*`[])/g, '\\$1');
}

/**
 * Gửi một tin vào nhóm vận hành XECA + nhóm của kho trung chuyển của yêu cầu (kv_hub.telegram_chat) — SPEC §6.
 * @param {(hub: object|null) => string} text nội dung thô (escape Markdown ở đây)
 * @param {{provider?: object, code?: string}} [opts]
 */
async function sendTelegram(db, requestId, text, {provider, code, targets} = {}){
    const want = targets || ['xeca', 'hub'];
    const hub = await hubOfRequest(db, requestId);
    const chats = telegramChats(
        want.includes('xeca') ? await readSetting(db, 'xeca-khovan.telegram.ops_group') : null,
        want.includes('hub') ? hub && hub.telegram_chat : null,
        want.includes('btcom') ? await ownerChat(db, requestId) : null);
    const tg = chats.length ? (provider || await getProvider(db, SETTING.TELEGRAM)) : null;
    if (!tg || !chats.length){
        db.app.logger.warn({code}, 'kv notify: chưa cấu hình provider telegram hoặc nhóm Telegram (ops_group / kho trung chuyển)');
        return {skipped: true};
    }
    const message = escapeMarkdown(text(hub));
    const out = {sent: 0, failed: 0};
    let failure = null;
    for (const chat of chats){
        try {
            await tg.send({channel_id: chat, message});
            out.sent += 1;
        } catch (e){
            out.failed += 1;
            failure = failure || e;
            db.app.logger.error({err: e.message, code, chat}, 'kv notify: gửi Telegram lỗi');
        }
    }
    // Chỉ retry khi mọi nhóm đều lỗi — retry khi một nhóm đã nhận sẽ gửi lặp vào nhóm đó.
    if (!out.sent && failure) throw failure;
    return out;
}

const adapters = {
    /** Thông báo hệ thống (chuông trên web) cho vận hành có việc cần làm — SPEC §6.5. */
    async system(db, n){
        if (!n.request_id) return {skipped: true};
        const req = (await db.pool.query('SELECT * FROM kv_request WHERE id = $1', [n.request_id])).rows[0];
        if (!req) return {skipped: true};
        // b13: thông báo nhập kho cho Vận hành BTCOM — chuông web XECA (YCBS-01 §5.5; người dùng chốt 26/10/2026).
        if (n.action === 'stock_in') await notifyBtcomOps(db, req, n);
        const tasks = opsTasks(req);
        if (!tasks.length) return {skipped: true};
        // Không gửi trùng khi job chạy lại: khoá theo phiên bản yêu cầu.
        const key = `${req.id}:${req.version}`;
        const dup = await db.pool.query("SELECT 1 FROM sys_notification WHERE meta->>'kv_key' = $1 LIMIT 1", [key]);
        if (dup.rowCount) return {skipped: 'duplicate'};
        const hub = req.hub ? (await db.pool.query('SELECT name, partner FROM kv_hub WHERE id = $1', [req.hub])).rows[0] : null;
        const where = hub ? ` · ${[hub.partner, hub.name].filter(Boolean).join(' · ')}` : '';
        const url = `/admin/xeca-khovan/request?id=${req.id}`;
        const meta = {kv_key: key, oid: `kv.request:${req.id}`, request_id: req.id};
        const write = (receiver, message) => db.pool.query(
            `INSERT INTO sys_notification (message, receiver, is_read, target_url, meta, created_at, updated_at)
             VALUES ($1, $2, false, $3, $4, NOW(), NOW())`, [message, receiver, url, JSON.stringify(meta)]);

        const recipients = await opsRecipients(db, req, tasks.map(t => t.perm));
        const when = SCHEDULE_STEPS.includes(n.step) ? scheduleLines(req).join(' · ') : '';
        const message = `[XECA ${req.code}] ${ACTION_TEXT[n.action] || STEP_TEXT[n.step] || n.action} — ${statusText(req.status, hub && hub.partner)}${where}. ` +
            `${when ? `${when}. ` : ''}Cần: ${tasks.map(t => t.text).join(' / ')}`;
        for (const r of recipients) await write(r.id, message);
        if (recipients.length){
            // Nhắc lại sau 5 phút nếu chưa đọc (URD b2) — job trễ kv-remind, jobId theo kv_key.
            await queues.enqueueOpsRemind(db, {request_id: req.id, status: req.status, kv_key: key});
            return {sent: recipients.length};
        }

        // Không có ai nhận việc (URD b2 ngoại lệ): cảnh báo vận hành XECA.
        const warn = `[XECA ${req.code}] KHÔNG có tài khoản vận hành nào nhận việc "${tasks.map(t => t.text).join(' / ')}"${where} — ` +
            'kiểm tra role / người thuộc kho trung chuyển';
        const xeca = await xecaOps(db);
        for (const r of xeca) await write(r.id, warn);
        db.app.logger.warn({code: req.code, tasks: tasks.map(t => t.name)}, 'kv notify: không có tài khoản vận hành nhận việc');
        return {sent: 0, warned: xeca.length};
    },
    /** Nhóm vận hành XECA + nhóm của kho trung chuyển của yêu cầu (kv_hub.telegram_chat) — SPEC §6. */
    async telegram(db, n, provider){
        const sched = n.request_id && SCHEDULE_STEPS.includes(n.step)
            ? (await db.pool.query('SELECT pickup_time, hn_arrive_time FROM kv_request WHERE id = $1', [n.request_id])).rows[0]
            : null;
        return sendTelegram(db, n.request_id, hub => formatMessage(n, hub, sched), {provider, code: n.code, targets: targetsFor(n)});
    },
    /**
     * Nhóm Zalo vận hành (SPEC-zalo-bot-nhom): cùng nội dung tin vào nhóm Telegram XECA (mục tiêu 'xeca'), chữ thường không Markdown;
     * ops_events = 'basic' (mặc định): mẫu tin riêng ngắn (lib/zalo-basic.js), chỉ yêu cầu mới / sửa và xác nhận của đối tác;
     * 'important' thì chỉ loại tin quan trọng. Tin dựng sẵn (n.zalo_text — nhắc quá hạn, chốt bảng kê, cảnh báo Quản trị) gửi nguyên văn.
     */
    async zalo(db, n, provider){
        const cfg = await zalo.config(db);
        if (!cfg.enabled) return {skipped: 'disabled'};
        if (!zalo.wants(cfg, n, n.zalo_text ? null : targetsFor(n))) return {skipped: 'filtered'};
        let text = n.zalo_text;
        if (!text && cfg.events === 'basic'){
            text = await require('./zalo-basic').basicText(db, n);
            if (!text) return {skipped: 'filtered'};
        } else if (!text){
            const sched = n.request_id && SCHEDULE_STEPS.includes(n.step)
                ? (await db.pool.query('SELECT pickup_time, hn_arrive_time FROM kv_request WHERE id = $1', [n.request_id])).rows[0]
                : null;
            text = formatMessage(n, await hubOfRequest(db, n.request_id), sched);
        }
        return zalo.send(db, text, {provider, code: n.code, kind: n.zalo_kind || n.action});
    },
    async fcm(db, n, provider){
        if (!n.request_id) return {skipped: true}; // cảnh báo SLA / outbox dead: chỉ gửi Telegram vận hành
        const req = (await db.pool.query(
            'SELECT id, code, leg, status, version, hn_driver, sn_driver, trip, pickup_time, hn_arrive_time FROM kv_request WHERE id = $1',
            [n.request_id])).rows[0];
        if (!req) return {skipped: true};
        const trip = req.trip ? (await db.pool.query('SELECT driver FROM kv_trip WHERE id = $1', [req.trip])).rows[0] : null;
        const plan = planPush(req, trip && trip.driver);
        // b9 lệch số: biên bản chênh lệch chờ tài xế XECA xác nhận (YCBS-01 §5.4) — chỉ báo khi biên bản vừa lập.
        // YCBS-03 Gói J: tin cho tài xế XECA khi Lilog cập nhật số xuất kho / thủ kho không đồng ý số báo thiếu.
        const hnText = n.action === 'lilog_adjusted' ? 'Số xuất kho đã cập nhật, tờ khai điện tử đã cấp lại'
            : n.action === 'lilog_shortage_declined' ? `Thủ kho không đồng ý số báo thiếu — đếm lại với thủ kho${n.reason ? ` (${n.reason})` : ''}` : null;
        if (hnText && req.hn_driver){
            const i = plan.findIndex(p => p.party === req.hn_driver);
            if (i >= 0) plan[i] = Object.assign({}, plan[i], {body: hnText}); else plan.push({party: req.hn_driver, body: hnText});
        }
        if (n.action === 'receive_handover' && n.diff > 0 && req.hn_driver && !plan.some(p => p.party === req.hn_driver)){
            plan.push({party: req.hn_driver, body: 'Cần làm: Xác nhận biên bản chênh lệch tại bến'});
        }
        // BTCOM sửa đơn trên Lilog: tài xế đã gán bị gỡ — báo cả hai (YCBS-01 §5.8).
        for (const party of n.unassigned || []){
            if (!plan.some(p => p.party === party)) plan.push({party, body: 'BTCOM sửa đơn — bạn đã được gỡ khỏi đơn này'});
        }
        if (n.action === 'sla' && n.targets && n.targets.includes('driver') && req.sn_driver){
            plan.push({party: req.sn_driver, body: `Nhắc: ${n.sla}`});
        } else if (n.action === 'sla'){
            return {skipped: true};
        }
        if (!plan.length) return {skipped: true};
        const fcm = provider || await getProvider(db, SETTING.FCM);
        if (!fcm) db.app.logger.warn({code: n.code}, 'kv notify: chưa có Service Provider xeca-fcm');
        const out = {sent: 0, failed: 0, invalid: 0, notices: 0};
        let failure = null;
        for (const item of plan){
            // Việc cần làm -> ghi kv_notice + lịch nhắc 5/15 phút (§6.2), ghi cả khi tài xế chưa có máy / chưa có provider.
            if (item.action && await recordNotice(db, req, item)) out.notices += 1;
            let result = {status: 'no_provider'};
            if (fcm){
                try {
                    // Không đẩy cho chính người vừa thao tác (họ đang cầm app).
                    const r = await pushToParty(db, fcm, req, item.party, item.body, {excludeUsername: n.actor});
                    out.sent += r.sent;
                    out.failed += r.failed;
                    out.invalid += r.invalid;
                    result = pushOutcome(r);
                } catch (e){
                    failure = failure || e;
                    result = {status: 'error', error: e.message};
                }
            }
            if (item.action) await recordPush(db, req, item.party, result);
        }
        if (failure) throw failure; // Bull retry job này; lần chạy lại ghi đè kết quả push
        return fcm ? out : Object.assign({skipped: true}, out);
    },
};

/**
 * Ghi 1 thông báo việc cần làm và xếp job nhắc. Trùng (request, party, version) — job kv-notify chạy lại — thì bỏ qua.
 * @returns {boolean} true nếu ghi mới
 */
async function recordNotice(db, req, item){
    const id = crypto.randomUUID();
    const rs = await db.pool.query(
        `INSERT INTO kv_notice (id, request, party_id, role, action, body, status_at_send, version_at_send, sent_at, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW(), NOW(), NOW())
         ON CONFLICT (request, party_id, version_at_send) DO NOTHING RETURNING id`,
        [id, req.id, item.party, item.role, item.action, item.body, req.status, req.version]);
    if (!rs.rowCount) return false;
    await queues.enqueueRemind(db, id, 'remind');
    await queues.enqueueRemind(db, id, 'escalate');
    return true;
}

/**
 * Kết quả gửi cho 1 tài xế -> push_status / push_sent / push_error (SPEC §6.1).
 * @param {{devices: number, excluded: number, sent: number, failed: number, errors: string[], mode?: string}} r kết quả pushToParty
 */
function pushOutcome(r){
    if (!r.devices) return {status: 'no_device', sent: 0};
    if (r.devices === r.excluded) return {status: 'actor', sent: 0};
    if (r.mode === 'log') return {status: 'logged', sent: 0};
    const codes = r.errors.join(', ');
    if (r.sent > 0) return {status: 'sent', sent: r.sent, error: r.failed ? `${r.failed} máy lỗi${codes ? ': ' + codes : ''}` : null};
    return {status: 'failed', sent: 0, error: codes || `${r.failed} máy lỗi`};
}

/** Ghi kết quả push vào kv_notice của lần báo (request, party, version). */
async function recordPush(db, req, party, result){
    await db.pool.query(
        `UPDATE kv_notice SET push_status = $4, push_sent = $5, push_error = $6, pushed_at = NOW(), updated_at = NOW()
         WHERE request = $1 AND party_id = $2 AND version_at_send = $3`,
        [req.id, party, req.version, result.status, result.sent || 0, result.error ? String(result.error).slice(0, 255) : null]);
}

/**
 * Đẩy 1 tin tới mọi máy của các tài khoản thuộc party (gom theo tài khoản để data.username đúng người nhận).
 * @param {{excludeUsername?: string, usernames?: string[]}} opts usernames: gửi theo danh sách tài khoản thay cho party
 */
async function pushToParty(db, fcm, req, party, body, opts = {}){
    const all = opts.usernames
        ? (await db.pool.query(`SELECT d.token, d.username FROM kv_device d JOIN account a ON a.username = d.username
             WHERE d.username = ANY($1) AND a.active`, [opts.usernames])).rows
        : (await db.pool.query(`SELECT d.token, d.username FROM kv_device d JOIN account a ON a.username = d.username
             WHERE d.party_id = $1 AND a.active`, [party])).rows;
    const devices = all.filter(d => d.username !== opts.excludeUsername);
    const byUser = new Map();
    for (const d of devices){
        if (!byUser.has(d.username)) byUser.set(d.username, []);
        byUser.get(d.username).push(d.token);
    }
    const out = {devices: all.length, excluded: all.length - devices.length, sent: 0, failed: 0, invalid: 0, errors: [], mode: null};
    for (const [username, tokens] of byUser){
        const r = await fcm.send(tokens, {title: `XECA · ${req.code}`, body,
            data: {type: 'kv_request', request_id: req.id, code: req.code, username}});
        out.sent += r.sent;
        out.failed += r.failed;
        out.mode = r.mode || out.mode;
        for (const c of r.errors || []) if (!out.errors.includes(c)) out.errors.push(c);
        if (r.invalid.length){
            out.invalid += r.invalid.length;
            await db.pool.query('DELETE FROM kv_device WHERE token = ANY($1)', [r.invalid]);
        }
    }
    return out;
}

/** Chuông web cho Vận hành BTCOM của chủ hàng (có quyền xem giá BTCOM, phạm vi theo chủ hàng). */
async function notifyBtcomOps(db, req, n){
    const recipients = await opsRecipients(db, req, [auth.PRICE_BTCOM.id]);
    const key = `${req.id}:${req.version}:btcom`;
    const dup = await db.pool.query("SELECT 1 FROM sys_notification WHERE meta->>'kv_key' = $1 LIMIT 1", [key]);
    if (dup.rowCount) return 0;
    const extra = n.flags && (n.flags.expired || n.flags.damaged) ? ' — có dòng không nhập kho, xem biên bản' : '';
    for (const r of recipients){
        await db.pool.query(
            `INSERT INTO sys_notification (message, receiver, is_read, target_url, meta, created_at, updated_at)
             VALUES ($1, $2, false, $3, $4, NOW(), NOW())`,
            [`[XECA ${req.code}] Đã nhập kho đối tác${extra}`, r.id, `/admin/xeca-khovan/request?id=${req.id}`,
                JSON.stringify({kv_key: key, oid: `kv.request:${req.id}`, request_id: req.id})]);
    }
    return recipients.length;
}

const ADAPTERS = Object.keys(adapters);

/** Chạy 1 adapter — lỗi ném ra để Bull retry riêng job của adapter này. */
async function notifyOne(db, name, n, provider){
    if (!adapters[name]) throw new Error(`kv notify: không có adapter ${name}`);
    return adapters[name](db, n, provider);
}

/**
 * Chạy mọi adapter trong 1 lần (gọi trực tiếp, vd outbox dead; job cũ chưa tách adapter).
 * Adapter lỗi chỉ ghi log để không chặn adapter khác.
 * @param {object} [providers] {telegram, fcm} — tiêm cho test
 */
async function notify(db, n, providers = {}){
    const out = {};
    for (const name of ADAPTERS){
        try {
            out[name] = await notifyOne(db, name, n, providers[name]);
        } catch (e){
            db.app.logger.error({err: e.message, adapter: name, code: n.code}, 'kv notify adapter failed');
            out[name] = {error: e.message};
        }
    }
    return out;
}

/**
 * Nhóm Telegram nhận tin chốt bảng kê (YCBS-03 §3.3 mục 9): nhóm XECA + nhóm của bên liên quan —
 * đối tác: nhóm của mọi kho trung chuyển đang hoạt động thuộc đối tác; BTCOM: nhóm của chủ hàng (kv_owner).
 */
async function statementChats(db, st){
    const party = st.party == null ? '' : String(st.party);
    const own = !party ? [] : st.relation === 'xeca_partner'
        ? (await db.pool.query("SELECT telegram_chat FROM kv_hub WHERE COALESCE(partner, '') = $1 AND active", [party])).rows
        : (await db.pool.query('SELECT telegram_chat FROM kv_owner WHERE owner::text = $1', [party])).rows;
    return telegramChats(await readSetting(db, 'xeca-khovan.telegram.ops_group'), ...own.map(r => r.telegram_chat));
}

/** Nội dung tin chốt bảng kê: kỳ, tổng tiền, hạn phản hồi 05 ngày làm việc. Không có thông tin cá nhân. */
function statementClosedText(st, deadline){
    const billing = require('./billing');
    const rel = st.relation === 'xeca_partner' ? 'XECA – đối tác' : 'XECA – BTCOM';
    const money = Math.round(Number(st.total || 0)).toLocaleString('vi-VN');
    const d = billing.vnDate(deadline).split('-');
    return `[XECA] Đã chốt bảng kê ${rel} · ${st.party_name || st.party || 'chưa xác định'} · kỳ ${billing.periodText(st.period)}. ` +
        `Tổng tiền: ${money} đồng. Hạn phản hồi: ${d[2]}/${d[1]}/${d[0]} (05 ngày làm việc; quá hạn coi như chấp thuận). ` +
        'Xem và xác nhận tại XECA Kho vận → Bảng kê tháng.';
}

/** Gửi tin chốt bảng kê (chỉ Telegram — đợt này không làm chuông web). */
async function notifyStatementClosed(db, st, {provider} = {}){
    const billing = require('./billing');
    const calendar = require('./calendar');
    const text = statementClosedText(st, billing.responseDeadline(st.closed_at || new Date(), await calendar.holidays(db.pool)));
    // Nhóm Zalo vận hành: job riêng, không phụ thuộc Telegram (SPEC-zalo-bot-nhom).
    await zalo.enqueueText(db, text, {kind: 'statement', code: st.id,
        jobId: `kv-zalo-statement-${st.id}-${new Date(st.closed_at || Date.now()).getTime()}`});
    const chats = await statementChats(db, st);
    const tg = chats.length ? (provider || await getProvider(db, SETTING.TELEGRAM)) : null;
    if (!tg){
        db.app.logger.warn({statement: st.id}, 'kv notify: chưa cấu hình provider hoặc nhóm Telegram cho tin chốt bảng kê');
        return {skipped: true};
    }
    const message = escapeMarkdown(text);
    const out = {sent: 0, failed: 0};
    for (const chat of chats){
        try {
            await tg.send({channel_id: chat, message});
            out.sent += 1;
        } catch (e){
            out.failed += 1;
            db.app.logger.error({err: e.message, statement: st.id, chat}, 'kv notify: gửi Telegram chốt bảng kê lỗi');
        }
    }
    return out;
}

const ALERT_EVERY_MS = 3600 * 1000;
const alertSentAt = new Map(); // dự phòng khi không có Redis

/**
 * Giữ chỗ gửi cảnh báo [key] tối đa một lần mỗi [everyMs] (mặc định một giờ; Redis SET NX PX — mọi bản máy chủ dùng chung;
 * không có Redis thì theo tiến trình).
 */
async function claimAlert(db, key, now = Date.now(), everyMs = ALERT_EVERY_MS){
    if (db.redis){
        const ok = await db.redis.set(`kv:alert:${key}`, String(now), 'PX', everyMs, 'NX').catch(() => null);
        return ok === 'OK';
    }
    const last = alertSentAt.get(key);
    if (last && now - last < everyMs) return false;
    alertSentAt.set(key, now);
    return true;
}

/**
 * Cảnh báo hệ thống cho Quản trị (YCBS-03 gói A, quyết định 01/12/2026): chuông trên trang web cho mọi tài khoản đang hoạt động có
 * quyền kv_manage + tin vào nhóm Telegram XECA (+ nhóm Zalo vận hành khi bật, job riêng); mỗi [key] tối đa một lần mỗi giờ
 * (everyMs đổi được — hết hạn mức Zalo: một lần mỗi ngày). Không đưa thông tin cá nhân vào nội dung.
 * @param {{provider?: object, zalo?: boolean}} [opts] zalo: false — không gửi vào nhóm Zalo (cảnh báo về chính bot Zalo)
 * @returns {{skipped?: string, web?: number, telegram?: number, zalo?: boolean}}
 */
async function alertAdmins(db, {key, text, url = '/admin/xeca-khovan/settings', everyMs}, {provider, zalo: toZalo = true} = {}){
    if (!(await claimAlert(db, key, Date.now(), everyMs))) return {skipped: 'rate_limited'};
    const admins = (await db.pool.query(
        `SELECT DISTINCT a.id FROM account a JOIN account_role ar ON ar.user_id = a.id JOIN role r ON r.id = ar.role_id
         WHERE a.active AND (',' || replace(COALESCE(r.granted, ''), ' ', '') || ',') LIKE $1`, [`%,${auth.MANAGE.id},%`])).rows;
    const message = `[XECA] ${text}`;
    for (const a of admins){
        await db.pool.query(
            `INSERT INTO sys_notification (message, receiver, is_read, target_url, meta, created_at, updated_at)
             VALUES ($1, $2, false, $3, $4, NOW(), NOW())`, [message, a.id, url, JSON.stringify({kv_alert: key})]);
    }
    let telegram = 0;
    const chats = telegramChats(await readSetting(db, 'xeca-khovan.telegram.ops_group'));
    const tg = chats.length ? (provider || await getProvider(db, SETTING.TELEGRAM)) : null;
    for (const chat of tg ? chats : []){
        try {
            await tg.send({channel_id: chat, message: escapeMarkdown(message)});
            telegram++;
        } catch (e){
            db.app.logger.error({err: e.message, key, chat}, 'kv alert: gửi Telegram lỗi');
        }
    }
    const z = toZalo ? await zalo.enqueueText(db, message, {kind: 'admin_alert', code: key}) : null;
    db.app.logger.warn({key, web: admins.length, telegram}, 'kv alert: đã cảnh báo Quản trị');
    return z && (z.queued || z.sent) ? {web: admins.length, telegram, zalo: true} : {web: admins.length, telegram};
}

module.exports = {alertAdmins, claimAlert, ALERT_EVERY_MS,
    notify, notifyOne, ADAPTERS, formatMessage, escapeMarkdown, planPush, fmtTime, scheduleLines, pushToParty, pushOutcome, recordNotice, recordPush,
    DRIVER_ACTION_TEXT, ACTION_TEXT, opsTasks, opsRecipients, telegramChats, sendTelegram, targetsFor, statementChats, statementClosedText,
    notifyStatementClosed};
