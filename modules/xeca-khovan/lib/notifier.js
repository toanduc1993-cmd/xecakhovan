/**
 * Thông báo (ADR XK-0005): nhóm Telegram vận hành (provider 'telegram' của Lilog) + đẩy trên app tài xế
 * (provider 'xeca-fcm', SPEC §6.1). Mỗi adapter là 1 job kv-notify riêng (queues.enqueueNotify) — lỗi tạm thời
 * chỉ retry đúng adapter đó, không gửi lặp ở kênh đã thành công.
 * Không đưa PII vào nội dung (chỉ mã yêu cầu, bước, trạng thái, người thao tác).
 */
const {STATUS_TEXT, S, LEG, ROLE, availableActions} = require('./state-machine');
const crypto = require('crypto');
const {getProvider, readSetting, SETTING} = require('./providers');
const queues = require('./queues');

const STEP_TEXT = {
    1: 'BTCOM cập nhật yêu cầu', 2: 'Yêu cầu mới từ BTCOM', 3: 'Đối tác xác nhận/từ chối', 4: 'Tài xế đối tác chốt lịch',
    5: 'XECA phân công tài xế', 6: 'Tài xế XECA nhận việc', 7: 'Đã nhận hàng tại kho tổng', 8: 'Yêu cầu bàn giao tại bến',
    9: 'Bàn giao tại bến', 10: 'Bắt đầu vận chuyển về kho', 11: 'Yêu cầu nhập kho', 12: 'Đã nhập kho trung chuyển',
    14: 'Lệnh giao bưu điện mới', 15: 'Xác nhận lệnh giao', 16: 'Gán chuyến giao', 17: 'Xuất kho',
    18: 'Đã giao bưu điện', 19: 'Hoàn tất giao', 20: 'Đã lưu biên bản',
};

function formatMessage(n){
    const lines = [
        `[XECA Kho vận] ${n.code}`,
        `${STEP_TEXT[n.step] || n.action} — ${STATUS_TEXT[n.to_status] || n.to_status}`,
        `Người thực hiện: ${n.actor}`,
    ];
    if (n.diff > 0) lines.push(`CẢNH BÁO: ${n.diff} dòng chênh lệch số lượng`);
    if (n.sla) lines.push(`SLA: ${n.sla}`);
    return lines.join('\n');
}

/** Tên thao tác của tài xế — khớp nhãn trên app (SPEC app §4.4). */
const DRIVER_ACTION_TEXT = {
    schedule: 'Chốt lịch nhận hàng tại bến', accept_hn: 'Nhận việc', pick_up: 'Nhận hàng tại kho tổng',
    request_handover: 'Yêu cầu bàn giao tại bến', receive_handover: 'Nhận hàng tại bến',
    start_transit: 'Bắt đầu vận chuyển về kho', request_stock_in: 'Yêu cầu nhập kho trung chuyển',
    ship: 'Nhận hàng xuất kho', deliver: 'Giao cho bưu điện', complete: 'Hoàn tất giao',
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
        if (next) add(party, `Cần làm: ${DRIVER_ACTION_TEXT[next]}`, role, next);
    }
    return out;
}

// Telegram provider mặc định parse_mode=Markdown -> escape ký tự đặc biệt (username có dấu _).
function escapeMarkdown(text){
    return String(text).replace(/([_*`[])/g, '\\$1');
}

const adapters = {
    async telegram(db, n, provider){
        const chat = await readSetting(db, 'xeca-khovan.telegram.ops_group');
        const tg = chat ? (provider || await getProvider(db, SETTING.TELEGRAM)) : null;
        if (!tg || !chat){
            db.app.logger.warn({code: n.code}, 'kv notify: chưa cấu hình provider telegram hoặc xeca-khovan.telegram.ops_group');
            return {skipped: true};
        }
        await tg.send({channel_id: chat, message: escapeMarkdown(formatMessage(n))});
        return {sent: true};
    },
    async fcm(db, n, provider){
        if (!n.request_id) return {skipped: true}; // cảnh báo SLA / outbox dead: chỉ gửi Telegram vận hành
        const req = (await db.pool.query('SELECT id, code, leg, status, version, hn_driver, sn_driver, trip FROM kv_request WHERE id = $1',
            [n.request_id])).rows[0];
        if (!req) return {skipped: true};
        const trip = req.trip ? (await db.pool.query('SELECT driver FROM kv_trip WHERE id = $1', [req.trip])).rows[0] : null;
        const plan = planPush(req, trip && trip.driver);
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
        ? (await db.pool.query('SELECT token, username FROM kv_device WHERE username = ANY($1)', [opts.usernames])).rows
        : (await db.pool.query('SELECT token, username FROM kv_device WHERE party_id = $1', [party])).rows;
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

module.exports = {notify, notifyOne, ADAPTERS, formatMessage, escapeMarkdown, planPush, pushToParty, pushOutcome, recordNotice, recordPush,
    DRIVER_ACTION_TEXT};
