/**
 * Tìm chat_id nhóm Telegram bằng getUpdates của bot XECA (SPEC §6.6) — không dùng webhook.
 * Vận hành gõ lệnh trong nhóm (privacy mode chỉ cho bot nhận lệnh) hoặc thêm bot vào nhóm, rồi bấm "Tìm nhóm" trên web.
 */
const crypto = require('crypto');
const {SETTING, readSetting, getProvider} = require('./providers');
const {escapeMarkdown} = require('./notifier');

const GROUP_TYPES = new Set(['group', 'supergroup', 'channel']);
// Lấy 100 update mới nhất; Telegram bỏ update cũ hơn (bot XECA không đọc update ở chỗ khác).
const UPDATES_PARAMS = {offset: -100, limit: 100, timeout: 0};

/** Chat trong một update + thời điểm + sự kiện kèm theo (nâng supergroup, bot bị xoá khỏi nhóm). */
function unpack(u){
    const msg = u.message || u.edited_message || u.channel_post || u.edited_channel_post;
    if (msg && msg.chat){
        return {chat: msg.chat, date: msg.date, migrated_to: msg.migrate_to_chat_id, migrated_from: msg.migrate_from_chat_id};
    }
    const member = u.my_chat_member;
    if (member && member.chat){
        const status = member.new_chat_member && member.new_chat_member.status;
        return {chat: member.chat, date: member.date, active: !['left', 'kicked'].includes(status)};
    }
    return null;
}

/**
 * Gom các nhóm trong danh sách update (theo thứ tự update_id tăng dần): mỗi chat_id một dòng, thông tin mới nhất thắng.
 * @returns {{id: string, title: string, type: string, last_at: string, active: boolean, migrated_to: string|null}[]} mới nhất trước
 */
function chatsFromUpdates(updates){
    const byId = new Map();
    const touch = (chat, date) => {
        const id = String(chat.id);
        const c = byId.get(id) || {id, title: '', type: chat.type, last_at: null, active: true, migrated_to: null};
        c.title = chat.title || c.title;
        c.type = chat.type || c.type;
        if (date) c.last_at = new Date(date * 1000).toISOString();
        byId.set(id, c);
        return c;
    };
    const sorted = [...(updates || [])].sort((a, b) => a.update_id - b.update_id);
    for (const u of sorted){
        const x = unpack(u);
        if (!x || !GROUP_TYPES.has(x.chat.type)) continue;
        const c = touch(x.chat, x.date);
        if (x.active !== undefined) c.active = x.active;
        if (x.migrated_to) c.migrated_to = String(x.migrated_to);
        if (x.migrated_from){
            // Tin dịch vụ trong supergroup mới: nhóm cũ (id khác) đã chuyển sang nhóm này.
            touch({id: x.migrated_from, title: x.chat.title, type: 'group'}).migrated_to = c.id;
        }
    }
    return [...byId.values()].sort((a, b) => String(b.last_at || '').localeCompare(String(a.last_at || '')));
}

/** Gắn used_by: nhóm vận hành XECA (setting) và kho trung chuyển đang dùng chat_id đó. */
async function markUsage(db, chats){
    if (!chats.length) return chats;
    const ids = chats.map(c => c.id);
    const ops = await readSetting(db, 'xeca-khovan.telegram.ops_group');
    const hubs = (await db.pool.query('SELECT name, telegram_chat FROM kv_hub WHERE telegram_chat = ANY($1::text[]) ORDER BY name',
        [ids])).rows;
    for (const c of chats){
        c.used_by = [];
        if (ops && String(ops).trim() === c.id) c.used_by.push('Nhóm vận hành XECA');
        for (const h of hubs) if (h.telegram_chat === c.id) c.used_by.push(h.name);
    }
    return chats;
}

// Error thường (không KvError): web gọi qua common-model-execute, endpoint này chỉ trả error.message.
function telegramError(e){
    const desc = (e.response && e.response.description) || e.message || '';
    if ((e.response && e.response.error_code === 409) || /webhook is active/i.test(desc)){
        return new Error(
            'Bot đang đặt webhook nên không đọc được getUpdates. Gỡ webhook của bot (deleteWebhook) hoặc dùng bot riêng cho XECA');
    }
    if ((e.response && e.response.error_code === 401) || /unauthorized/i.test(desc)){
        return new Error('Token bot Telegram sai (System → Service Providers)');
    }
    return new Error(`Telegram lỗi: ${desc}`);
}

async function botOf(db, provider){
    const tg = provider || await getProvider(db, SETTING.TELEGRAM);
    if (!tg) throw new Error('Chưa cấu hình Service Provider Telegram (setting xeca-khovan.telegram.provider)');
    return tg;
}

// Provider telegram (module system) chỉ có send/test: gọi thẳng _call để khỏi sửa module kế thừa.
async function call(tg, method, params){
    try {
        return await tg._call(method, params);
    } catch (e){
        throw telegramError(e);
    }
}

async function botName(tg){
    const me = await call(tg, 'getMe', {});
    return (me && me.username) || null;
}

/**
 * Nhóm mà bot đã nhận update trong 24 giờ qua.
 * @param {object} [provider] tiêm cho test; mặc định provider telegram của module
 * @returns {Promise<{bot: string|null, chats: object[]}>}
 */
async function findChats(db, provider){
    const tg = await botOf(db, provider);
    const bot = await botName(tg);
    const updates = await call(tg, 'getUpdates', UPDATES_PARAMS);
    return {bot, chats: await markUsage(db, chatsFromUpdates(updates))};
}

/* ---- Ghép nhóm (pair) — SPEC §6.6 ---- */

const PAIR_TTL_S = 600;
const pairKey = code => `kv:tg-pair:${code}`;
const PAIR_RE = /^\/pair(?:@(\S+))?\s+(\d{6})\b/i;

/**
 * Tin "/pair[@bot] <code>" trong một nhóm, gửi từ lúc tạo mã trở đi.
 * Lệnh gửi đích danh bot khác (@bot_khac) thì bỏ qua.
 * @param {number} since thời điểm tạo mã (ms); Telegram tính date theo giây nên lùi 1 giây
 * @returns {{id: string, title: string, type: string, message_id: number}|null} nhóm khớp mới nhất + tin /pair
 */
function findPairMessage(updates, code, bot, since){
    const sorted = [...(updates || [])].sort((a, b) => b.update_id - a.update_id);
    for (const u of sorted){
        const m = u.message;
        if (!m || !m.chat || !['group', 'supergroup'].includes(m.chat.type) || typeof m.text !== 'string') continue;
        if ((m.date + 1) * 1000 < since) continue;
        const x = m.text.trim().match(PAIR_RE);
        if (!x || x[2] !== code) continue;
        if (x[1] && bot && x[1].toLowerCase() !== bot.toLowerCase()) continue;
        return {id: String(m.chat.id), title: m.chat.title || '', type: m.chat.type, message_id: m.message_id};
    }
    return null;
}

/**
 * Tạo mã ghép cho kho trung chuyển (Redis, TTL 10 phút).
 * @returns {Promise<{code: string, bot: string|null, command: string, expires_at: string}>}
 */
async function pairStart(db, hubId, user, provider){
    const hub = (await db.pool.query('SELECT id FROM kv_hub WHERE id = $1', [hubId])).rows[0];
    if (!hub) throw new Error('Không tìm thấy kho trung chuyển');
    const bot = await botName(await botOf(db, provider)); // kiểm tra luôn token bot trước khi đưa mã cho người dùng
    const now = Date.now();
    const value = JSON.stringify({hub: hubId, user: (user && user.username) || null, created_at: now});
    for (let i = 0; i < 5; i++){
        const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
        if (await db.redis.set(pairKey(code), value, 'EX', PAIR_TTL_S, 'NX') === 'OK'){
            return {code, bot, command: `/pair${bot ? '@' + bot : ''} ${code}`,
                expires_at: new Date(now + PAIR_TTL_S * 1000).toISOString()};
        }
    }
    throw new Error('Không tạo được mã ghép, thử lại');
}

/**
 * Bot trả lời ngay tin /pair trong nhóm để báo ghép thành công. Tin /pair đã bị xoá thì gửi tin thường.
 * Gửi lỗi chỉ ghi log — nhóm đã ghép xong, không huỷ.
 */
async function replyPaired(db, tg, chat, hubName, hubId){
    const message = `✅ Đã ghép nhóm này với kho trung chuyển *${escapeMarkdown(hubName)}*. Tin về yêu cầu của kho sẽ gửi vào đây.`;
    try {
        try {
            await tg.send({channel_id: chat.id, message, root_id: chat.message_id});
        } catch (e){
            if (!chat.message_id || !/reply|not found/i.test(e.message)) throw e;
            await tg.send({channel_id: chat.id, message});
        }
    } catch (e){
        db.app.logger.warn({err: e.message, hub: hubId}, 'kv telegram pair: gửi tin xác nhận lỗi');
    }
}

/**
 * Kiểm tra nhóm đã dán lệnh ghép chưa; khớp thì gán kv_hub.telegram_chat (mã dùng một lần) + audit + trả lời trong nhóm.
 * @returns {Promise<{status: 'waiting'|'expired'|'paired', chat?: object}>}
 */
async function pairCheck(db, hubId, code, user, provider){
    if (!/^\d{6}$/.test(String(code || ''))) return {status: 'expired'};
    const raw = await db.redis.get(pairKey(code));
    const pending = raw ? JSON.parse(raw) : null;
    if (!pending || pending.hub !== hubId) return {status: 'expired'};

    const tg = await botOf(db, provider);
    const bot = await botName(tg);
    const chat = findPairMessage(await call(tg, 'getUpdates', UPDATES_PARAMS), String(code), bot, pending.created_at);
    if (!chat) return {status: 'waiting'};

    // Hai lần hỏi chạy song song: chỉ lần xoá được mã mới ghi; lần kia trả kết quả đã ghép.
    if (await db.redis.del(pairKey(code)) !== 1) return {status: 'paired', chat};
    const before = (await db.pool.query('SELECT name, telegram_chat FROM kv_hub WHERE id = $1', [hubId])).rows[0];
    if (!before) throw new Error('Không tìm thấy kho trung chuyển');
    await db.pool.query('UPDATE kv_hub SET telegram_chat = $1, updated_at = NOW() WHERE id = $2', [chat.id, hubId]);
    await db.log(user && user.username, 'Ghép nhóm Telegram cho kho trung chuyển', 'kv.hub.telegram_pair',
        {hub: hubId, before: before.telegram_chat, after: chat.id, chat_title: chat.title}); // objectid là INTEGER — không truyền UUID
    await replyPaired(db, tg, chat, before.name, hubId);
    return {status: 'paired', chat};
}

module.exports = {chatsFromUpdates, findChats, findPairMessage, pairStart, pairCheck, UPDATES_PARAMS, PAIR_TTL_S};
