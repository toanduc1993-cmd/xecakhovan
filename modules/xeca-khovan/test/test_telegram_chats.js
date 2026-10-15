const {describe, it} = require('node:test');
const assert = require('node:assert/strict');
const {chatsFromUpdates, findChats, findPairMessage, pairStart, pairCheck, UPDATES_PARAMS, PAIR_TTL_S} = require('../lib/telegram-chats');

const SN = {id: -1001111111111, title: 'Sao Nghệ - vận hành', type: 'supergroup'};
const OPS = {id: -1002222222222, title: 'XECA vận hành', type: 'supergroup'};
const msg = (update_id, chat, date, extra = {}) => ({update_id, message: Object.assign({message_id: update_id, chat, date, text: '/chatid'}, extra)});
const member = (update_id, chat, date, status) => ({update_id, my_chat_member: {chat, date, new_chat_member: {status}}});

describe('Telegram chat_id — gom nhóm từ getUpdates (SPEC §6.6)', () => {
    it('should list each group once with the latest title, newest first, and skip private chats', () => {
        const chats = chatsFromUpdates([
            msg(1, {id: SN.id, title: 'Sao Nghệ cũ', type: 'supergroup'}, 1000),
            msg(2, {id: 555, first_name: 'An', type: 'private'}, 1100),
            msg(3, OPS, 1200),
            msg(4, SN, 1300),
        ]);
        assert.deepEqual(chats.map(c => [c.id, c.title]), [[String(SN.id), SN.title], [String(OPS.id), OPS.title]]);
        assert.equal(chats[0].last_at, new Date(1300 * 1000).toISOString());
    });

    it('should find a group from my_chat_member when the bot is just added (no message yet)', () => {
        const [c] = chatsFromUpdates([member(1, SN, 1000, 'member')]);
        assert.equal(c.id, String(SN.id));
        assert.equal(c.active, true);
    });

    it('should mark a group inactive when the bot was removed, and active again when re-added', () => {
        assert.equal(chatsFromUpdates([msg(1, SN, 1000), member(2, SN, 1100, 'kicked')])[0].active, false);
        assert.equal(chatsFromUpdates([member(1, SN, 1000, 'left'), member(2, SN, 1100, 'administrator')])[0].active, true);
    });

    it('should point an upgraded group to its new supergroup chat_id (both migration messages)', () => {
        const old = {id: -4001234567, title: 'Văn Minh', type: 'group'};
        const sg = {id: -1003333333333, title: 'Văn Minh', type: 'supergroup'};
        for (const ups of [
            [msg(1, old, 1000, {migrate_to_chat_id: sg.id})],
            [msg(1, sg, 1000, {migrate_from_chat_id: old.id})],
        ]){
            const chats = chatsFromUpdates(ups);
            const o = chats.find(c => c.id === String(old.id));
            assert.equal(o.migrated_to, String(sg.id));
            if (chats.length > 1) assert.equal(chats.find(c => c.id === String(sg.id)).migrated_to, null);
        }
    });

    it('should process updates in update_id order even if Telegram returns them unsorted', () => {
        const [c] = chatsFromUpdates([member(2, SN, 1100, 'kicked'), msg(1, SN, 1000)]);
        assert.equal(c.active, false);
    });
});

/** db giả: setting ops_group + kv_hub đang dùng chat_id. */
function fakeDb({ops = '-', hubs = []} = {}){
    return {pool: {query: async (sql, params) => {
        if (/FROM res_setting/.test(sql)) return {rowCount: 1, rows: [{_value: ops}]};
        if (/FROM kv_hub/.test(sql)) return {rows: hubs.filter(h => params[0].includes(h.telegram_chat))};
        throw new Error('unexpected sql ' + sql);
    }}};
}

function fakeBot(updates, err){
    const calls = [];
    return {calls, async _call(method, params){
        calls.push({method, params});
        if (err && method === 'getUpdates') throw err;
        return method === 'getMe' ? {username: 'xeca_khovan_bot'} : updates;
    }};
}

describe('Telegram chat_id — findChats', () => {
    it('should read the latest 100 updates without a webhook and tag groups already in use', async () => {
        const bot = fakeBot([msg(1, SN, 1000), msg(2, OPS, 1100)]);
        const db = fakeDb({ops: String(OPS.id), hubs: [{name: 'Kho Nghi Lộc', telegram_chat: String(SN.id)}]});
        const r = await findChats(db, bot);
        assert.equal(r.bot, 'xeca_khovan_bot');
        assert.deepEqual(bot.calls.find(c => c.method === 'getUpdates').params, UPDATES_PARAMS);
        assert.equal(UPDATES_PARAMS.offset, -100);
        assert.deepEqual(r.chats.find(c => c.id === String(OPS.id)).used_by, ['Nhóm vận hành XECA']);
        assert.deepEqual(r.chats.find(c => c.id === String(SN.id)).used_by, ['Kho Nghi Lộc']);
    });

    it('should explain (not delete) an active webhook when getUpdates returns 409', async () => {
        const err = Object.assign(new Error('Conflict'), {response: {ok: false, error_code: 409,
            description: "Conflict: can't use getUpdates method while webhook is active; use deleteWebhook to delete the webhook first"}});
        const bot = fakeBot([], err);
        await assert.rejects(findChats(fakeDb(), bot), /webhook/);
        assert.equal(bot.calls.some(c => c.method === 'deleteWebhook'), false);
    });

    it('should reject a wrong bot token with a clear message', async () => {
        const err = Object.assign(new Error('Unauthorized'), {response: {ok: false, error_code: 401, description: 'Unauthorized'}});
        await assert.rejects(findChats(fakeDb(), fakeBot([], err)), /Token bot Telegram sai/);
    });

    it('should reject when the Telegram provider is not configured', async () => {
        const db = Object.assign(fakeDb(), {hasModel: () => false});
        await assert.rejects(findChats(db), /Chưa cấu hình Service Provider Telegram/);
    });
});

describe('Telegram ghép nhóm — tìm lệnh /pair (SPEC §6.6)', () => {
    const since = 1000 * 1000;
    const text = (update_id, chat, date, t) => ({update_id, message: {message_id: update_id, chat, date, text: t}});

    it('should match "/pair@bot <code>" and "/pair <code>" in a group sent after the code was created', () => {
        assert.equal(findPairMessage([text(1, SN, 1001, '/pair@xeca_khovan_bot 042195')], '042195', 'xeca_khovan_bot', since).id, String(SN.id));
        assert.equal(findPairMessage([text(1, SN, 1001, '/pair 042195')], '042195', 'xeca_khovan_bot', since).id, String(SN.id));
    });

    it('should reject a wrong code, another bot, a private chat, or a message older than the code', () => {
        assert.equal(findPairMessage([text(1, SN, 1001, '/pair 111111')], '042195', 'xeca_khovan_bot', since), null);
        assert.equal(findPairMessage([text(1, SN, 1001, '/pair@other_bot 042195')], '042195', 'xeca_khovan_bot', since), null);
        assert.equal(findPairMessage([text(1, {id: 7, type: 'private'}, 1001, '/pair 042195')], '042195', 'xeca_khovan_bot', since), null);
        assert.equal(findPairMessage([text(1, SN, 900, '/pair 042195')], '042195', 'xeca_khovan_bot', since), null);
    });

    it('should take the latest group when the command was pasted into several groups', () => {
        const r = findPairMessage([text(1, OPS, 1001, '/pair 042195'), text(2, SN, 1002, '/pair 042195')], '042195', 'b', since);
        assert.equal(r.id, String(SN.id));
    });
});

/** Redis giả (set NX EX / get / del) + pool giả cho kv_hub, log audit. */
function pairEnv(hub = {id: 'h1', name: 'Kho Nghi Lộc', telegram_chat: null}){
    const store = new Map(), logs = [], sqls = [];
    const db = {
        redis: {
            async set(k, v, ex, ttl, nx){ assert.equal(ex, 'EX'); assert.equal(nx, 'NX'); if (store.has(k)) return null; store.set(k, {v, ttl}); return 'OK'; },
            async get(k){ return store.has(k) ? store.get(k).v : null; },
            async del(k){ return store.delete(k) ? 1 : 0; },
        },
        pool: {query: async (sql, params) => {
            sqls.push({sql, params});
            if (/^SELECT/.test(sql)) return {rows: params[0] === hub.id ? [{...hub}] : []};
            if (/^UPDATE kv_hub SET telegram_chat/.test(sql)){ hub.telegram_chat = params[0]; return {rowCount: 1}; }
            throw new Error('unexpected sql ' + sql);
        }},
        log: async (...a) => { logs.push(a); },
        app: {logger: {warn(){}}},
    };
    return {db, store, logs, sqls, hub};
}

function pairBot(updates){
    const sent = [];
    return {sent, async _call(method){ return method === 'getMe' ? {username: 'xeca_khovan_bot'} : updates(); },
        async send(m){ sent.push(m); }};
}

describe('Telegram ghép nhóm — pairStart / pairCheck', () => {
    const USER = {username: 'vh.xeca'};

    it('should issue a 6-digit one-time code in Redis with a 10-minute TTL and the command to paste', async () => {
        const {db, store} = pairEnv();
        const r = await pairStart(db, 'h1', USER, pairBot(() => []));
        assert.match(r.code, /^\d{6}$/);
        assert.equal(r.command, `/pair@xeca_khovan_bot ${r.code}`);
        const saved = store.get(`kv:tg-pair:${r.code}`);
        assert.equal(saved.ttl, PAIR_TTL_S);
        assert.equal(JSON.parse(saved.v).hub, 'h1');
    });

    it('should refuse an unknown hub', async () => {
        const {db} = pairEnv();
        await assert.rejects(pairStart(db, 'nope', USER, pairBot(() => [])), /Không tìm thấy kho/);
    });

    it('should wait until the group posts the command, then bind the hub, audit, reply and burn the code', async () => {
        const {db, store, logs, hub} = pairEnv();
        let updates = [];
        const bot = pairBot(() => updates);
        const {code} = await pairStart(db, 'h1', USER, bot);
        assert.deepEqual(await pairCheck(db, 'h1', code, USER, bot), {status: 'waiting'});

        updates = [{update_id: 9, message: {message_id: 77, chat: SN, date: Math.ceil(Date.now() / 1000), text: `/pair@xeca_khovan_bot ${code}`}}];
        const r = await pairCheck(db, 'h1', code, USER, bot);
        assert.equal(r.status, 'paired');
        assert.equal(hub.telegram_chat, String(SN.id));
        assert.equal(store.size, 0, 'mã dùng một lần');
        assert.equal(logs[0][2], 'kv.hub.telegram_pair');
        assert.deepEqual(logs[0][3], {hub: 'h1', before: null, after: String(SN.id), chat_title: SN.title});
        assert.equal(logs[0][4], undefined, 'sys_log.objectid là INTEGER — không truyền UUID kho');
        assert.equal(bot.sent[0].channel_id, String(SN.id));
        assert.equal(bot.sent[0].root_id, 77, 'trả lời đúng tin /pair');
        assert.match(bot.sent[0].message, /Đã ghép nhóm.*Kho Nghi Lộc/);

        assert.deepEqual(await pairCheck(db, 'h1', code, USER, bot), {status: 'expired'}, 'mã đã dùng');
    });

    it('should NOT let a code issued for one hub pair another hub', async () => {
        const {db, hub} = pairEnv();
        const bot = pairBot(() => []);
        const {code} = await pairStart(db, 'h1', USER, bot);
        assert.deepEqual(await pairCheck(db, 'h2', code, USER, bot), {status: 'expired'});
        assert.equal(hub.telegram_chat, null);
    });

    it('should report an unknown or malformed code as expired without calling Telegram', async () => {
        const {db} = pairEnv();
        let called = false;
        const bot = {async _call(){ called = true; return []; }};
        assert.deepEqual(await pairCheck(db, 'h1', '123456', USER, bot), {status: 'expired'});
        assert.deepEqual(await pairCheck(db, 'h1', "1' OR 1=1", USER, bot), {status: 'expired'});
        assert.equal(called, false);
    });

    it('should send a plain message when the /pair message was deleted before the reply', async () => {
        const {db} = pairEnv();
        const now = Math.ceil(Date.now() / 1000);
        const bot = pairBot(() => [{update_id: 1, message: {message_id: 5, chat: SN, date: now, text: `/pair ${code}`}}]);
        const sent = [];
        bot.send = async m => {
            if (m.root_id) throw new Error('Bad Request: message to be replied not found');
            sent.push(m);
        };
        const {code} = await pairStart(db, 'h1', USER, bot);
        assert.equal((await pairCheck(db, 'h1', code, USER, bot)).status, 'paired');
        assert.equal(sent.length, 1);
        assert.equal(sent[0].root_id, undefined);
        assert.equal(sent[0].channel_id, String(SN.id));
    });

    it('should still pair when the confirmation message fails to send', async () => {
        const {db, hub} = pairEnv();
        const now = Math.ceil(Date.now() / 1000);
        const bot = pairBot(() => [{update_id: 1, message: {message_id: 1, chat: SN, date: now, text: `/pair ${code}`}}]);
        bot.send = async () => { throw new Error('Forbidden'); };
        const {code} = await pairStart(db, 'h1', USER, bot);
        assert.equal((await pairCheck(db, 'h1', code, USER, bot)).status, 'paired');
        assert.equal(hub.telegram_chat, String(SN.id));
    });
});
