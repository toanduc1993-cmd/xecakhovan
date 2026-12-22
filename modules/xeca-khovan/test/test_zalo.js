/**
 * Nhóm Zalo vận hành (SPEC-zalo-bot-nhom): kiểm thử với máy chủ Zalo GIẢ (http cục bộ) — không gọi Zalo thật.
 */
const {describe, it, before, after, beforeEach} = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const ZaloBot = require('../providers/zalo-bot');
const zalo = require('../lib/zalo');
const notifier = require('../lib/notifier');
const queues = require('../lib/queues');
const {handleRemind} = require('../lib/reminders');

const TOKEN = '1774:TESTTOKEN-khong-that';
const silent = {info(){}, warn(){}, error(){}, debug(){}};

/** Máy chủ Zalo giả: POST /bot<TOKEN>/<hàm>; kịch bản trả lời theo hàm (hết kịch bản -> ok). Ghi mọi yêu cầu. */
function fakeZalo(){
    const srv = {calls: [], script: {}, url: null};
    srv.server = http.createServer((req, res) => {
        let raw = '';
        req.on('data', c => { raw += c; });
        req.on('end', () => {
            const m = req.url.match(/^\/bot(.*)\/(\w+)$/);
            const method = m ? m[2] : '';
            const body = raw ? JSON.parse(raw) : {};
            srv.calls.push({method, token: m ? decodeURIComponent(m[1]) : null, body, at: Date.now()});
            res.setHeader('Content-Type', 'application/json');
            if (!m || decodeURIComponent(m[1]) !== TOKEN){
                res.statusCode = 401;
                return res.end(JSON.stringify({ok: false, error_code: 401, description: `Unauthorized ${req.url}`}));
            }
            const next = (srv.script[method] || []).shift();
            if (next && next.error_code){
                res.statusCode = next.http || 200;
                return res.end(JSON.stringify({ok: false, error_code: next.error_code, description: next.description || 'lỗi giả'}));
            }
            if (method === 'getMe'){
                return res.end(JSON.stringify({ok: true, result: {id: '1774', account_name: 'bot.test', account_type: 'BASIC',
                    can_join_groups: true, display_name: 'Bot XECA kho vận'}}));
            }
            res.end(JSON.stringify({ok: true, result: {message_id: `m${srv.calls.length}`, date: Date.now()}}));
        });
    });
    srv.reset = () => { srv.calls.length = 0; srv.script = {}; };
    srv.sends = () => srv.calls.filter(c => c.method === 'sendMessage');
    return srv;
}

const srv = fakeZalo();
before(() => new Promise(r => srv.server.listen(0, '127.0.0.1', () => { srv.url = `http://127.0.0.1:${srv.server.address().port}`; r(); })));
after(() => new Promise(r => srv.server.close(r)));
beforeEach(() => { srv.reset(); ZaloBot._resetThrottle(); });

const bot = (extra = {}) => new ZaloBot(Object.assign({mode: 'bot', token: TOKEN, baseURL: srv.url, logger: silent,
    min_interval_ms: 0, retries: 2, retry_delay_ms: 1}, extra));

/**
 * db giả: res_setting, kv_zalo_usage (đếm), kv_request / kv_hub (nội dung tin), Quản trị + sys_notification (cảnh báo),
 * Redis giả cho claimAlert, createJob ghi job.
 */
function fakeDb({settings = {}, redis = true} = {}){
    const db = {settings: Object.assign({}, settings), usage: {}, notices: [], jobs: [], kv: new Map()};
    db.app = {logger: silent};
    db.pool = {query: async (sql, params = []) => {
        if (/FROM res_setting WHERE id = \$1/.test(sql)){
            const v = db.settings[params[0]];
            return {rowCount: v == null ? 0 : 1, rows: v == null ? [] : [{_value: v}]};
        }
        if (/^INSERT INTO kv_zalo_usage/.test(sql.trim())){
            const [, month, sent, failed, err, quota] = params;
            const u = db.usage[month] || (db.usage[month] = {month, sent: 0, failed: 0, last_error: null, quota_at: null});
            u.sent += sent;
            u.failed += failed;
            if (err) u.last_error = err;
            if (quota) u.quota_at = new Date();
            return {rowCount: 1, rows: []};
        }
        if (/FROM kv_zalo_usage WHERE month/.test(sql)) return {rows: db.usage[params[0]] ? [db.usage[params[0]]] : []};
        if (/FROM kv_request r JOIN kv_hub h/.test(sql)) return {rows: [{name: 'Kho Nghi Lộc', partner: 'Sao Nghệ', telegram_chat: '-1002'}]};
        if (/FROM account a JOIN account_role/.test(sql)) return {rows: [{id: 7}]};
        if (/^INSERT INTO sys_notification/.test(sql.trim())){ db.notices.push(params[0]); return {rowCount: 1}; }
        if (/FROM kv_notice WHERE id/.test(sql)){
            return {rows: [{id: 'n1', request: 'r1', party_id: 5, role: 'drv_hn', body: 'Cần làm: Nhận việc', status_at_send: 'assigned',
                seen_at: null, escalated_at: null}]};
        }
        if (/SELECT id, code, status FROM kv_request/.test(sql)) return {rows: [{id: 'r1', code: 'KV1-9', status: 'assigned'}]};
        if (/FROM res_party/.test(sql)) return {rows: [{name: 'Tài xế A'}]};
        if (/^UPDATE kv_notice/.test(sql.trim())) return {rowCount: 1};
        return {rows: [], rowCount: 0};
    }};
    if (redis){
        db.redis = {set: async (k, v, px, ms, nx) => { if (db.kv.has(k)) return null; db.kv.set(k, {v, ms}); return 'OK'; },
            del: async k => db.kv.delete(k)};
        db.createJob = async (q, data, opts) => { db.jobs.push({q, data, opts}); };
    }
    return db;
}
const ON = {'xeca-khovan.zalo.enabled': 'true', 'xeca-khovan.zalo.ops_group': 'zgr-test123', 'xeca-khovan.zalo.ops_events': 'important',
    'xeca-khovan.telegram.ops_group': '-1001'};

const N = (over = {}) => Object.assign({request_id: 'r1', code: 'KV1-9', step: 3, action: 'confirm', to_status: 'confirmed',
    actor: 'nv_kho', diff: 0}, over);
const tgSpy = () => ({msgs: [], async send(m){ this.msgs.push(m); return {id: 1}; }});

describe('Bộ gửi xeca-zalo-bot (máy chủ Zalo giả)', () => {
    it('khai báo cho System → Service Providers, mặc định mode=log', () => {
        const cfg = ZaloBot.get_config();
        assert.equal(cfg.id, 'xeca-zalo-bot');
        assert.equal(cfg.config_template.mode, 'log');
        assert.ok('token' in cfg.config_template);
    });

    it('mode=log: không gọi Zalo', async () => {
        const r = await new ZaloBot({mode: 'log', baseURL: srv.url, logger: silent}).send({channel_id: 'zgr-1', message: 'x'});
        assert.equal(r.mode, 'log');
        assert.equal(srv.calls.length, 0);
    });

    it('gửi sendMessage POST JSON {chat_id, text}, không parse_mode', async () => {
        const r = await bot().send({channel_id: 'zgr-1', message: 'Xin chào *nhóm*'});
        assert.deepEqual(r, {sent: 1, parts: 1, message_ids: ['m1'], mode: 'bot'});
        assert.equal(srv.calls[0].method, 'sendMessage');
        assert.deepEqual(srv.calls[0].body, {chat_id: 'zgr-1', text: 'Xin chào *nhóm*'});
    });

    it('tách tin > 2000 ký tự thành nhiều tin ≤ 2000, đánh số (i/n)', async () => {
        const text = Array.from({length: 120}, (_, i) => `Dòng ${i} ${'đ'.repeat(30)}`).join('\n');
        assert.ok(text.length > 4000);
        const r = await bot().send({channel_id: 'zgr-1', message: text});
        const sends = srv.sends();
        assert.equal(r.sent, sends.length);
        assert.ok(sends.length >= 3);
        for (const [i, c] of sends.entries()){
            assert.ok(c.body.text.length <= 2000, `đoạn ${i + 1}: ${c.body.text.length} ký tự`);
            assert.ok(c.body.text.startsWith(`(${i + 1}/${sends.length}) `));
        }
        // Không mất chữ: ghép lại (bỏ tiền tố) đủ mọi dòng.
        const joined = sends.map(c => c.body.text.replace(/^\(\d+\/\d+\) /, '')).join('\n');
        assert.equal(joined.split('\n').length, 120);
        assert.equal(ZaloBot.splitText('a'.repeat(2000)).length, 1, 'đúng 2000 ký tự: một tin');
        assert.deepEqual(ZaloBot.splitText('   '), []);
    });

    for (const code of [403, 408, 503]){
        it(`lỗi ${code}: gửi lại giãn cách tăng dần, hết lượt thì báo lỗi gửi lại được`, async () => {
            srv.script.sendMessage = [{error_code: code}, {error_code: code}, {error_code: code}];
            const waits = [];
            const e = await bot({retry_delay_ms: 10, _sleep: async ms => { waits.push(ms); }}).send({channel_id: 'zgr-1', message: 'x'})
                .catch(err => err);
            assert.equal(e.code, code);
            assert.equal(e.retryable, true);
            assert.equal(srv.sends().length, 3, '1 lần + 2 lần gửi lại');
            assert.deepEqual(waits, [10, 20]);
        });
    }

    it('lỗi tạm thời rồi gửi được: một tin tới nhóm', async () => {
        srv.script.sendMessage = [{error_code: 403}];
        const r = await bot().send({channel_id: 'zgr-1', message: 'x'});
        assert.equal(r.sent, 1);
        assert.equal(srv.sends().length, 2);
    });

    for (const [code, flag] of [[429, 'quota'], [401, 'unauthorized'], [400], [404], [410], [422], [423]]){
        it(`lỗi ${code}: không gửi lại${flag ? ` (${flag})` : ''}`, async () => {
            srv.script.sendMessage = [{error_code: code}];
            const e = await bot().send({channel_id: 'zgr-1', message: 'x'}).catch(err => err);
            assert.equal(e.code, code);
            assert.equal(e.retryable, false);
            assert.equal(srv.sends().length, 1);
            if (flag) assert.equal(e[flag], true);
        });
    }

    it('lỗi không lộ mã bot (máy chủ trả lại đường dẫn có mã)', async () => {
        const other = new ZaloBot({mode: 'bot', token: 'MA-SAI-123', baseURL: srv.url, logger: silent, min_interval_ms: 0});
        const e = await other.send({channel_id: 'zgr-1', message: 'x'}).catch(err => err);
        assert.equal(e.code, 401);
        assert.doesNotMatch(e.message, /MA-SAI-123/);
        assert.match(e.message, /\*\*\*/);
    });

    it('lỗi mạng: gửi lại được (code 0)', async () => {
        const e = await bot({baseURL: 'http://127.0.0.1:1', retries: 0}).send({channel_id: 'zgr-1', message: 'x'}).catch(err => err);
        assert.equal(e.code, 0);
        assert.equal(e.retryable, true);
    });

    it('giới hạn tốc độ: các tin cách nhau ít nhất min_interval_ms', async () => {
        const b = bot({min_interval_ms: 60});
        await b.send({channel_id: 'zgr-1', message: 'một'});
        await b.send({channel_id: 'zgr-1', message: 'hai'});
        const [a, c] = srv.sends();
        assert.ok(c.at - a.at >= 55, `cách ${c.at - a.at}ms`);
    });

    it('tin dài lỗi giữa chừng: err.sent = số đoạn đã tới nhóm', async () => {
        srv.script.sendMessage = [{}, {error_code: 423}];
        const e = await bot().send({channel_id: 'zgr-1', message: 'x'.repeat(2500)}).catch(err => err);
        assert.equal(e.code, 423);
        assert.equal(e.sent, 1);
    });

    it('getMe / Test: tên bot, loại tài khoản', async () => {
        const r = await bot().test();
        assert.match(r.message, /Bot XECA kho vận \(BASIC\)/);
        assert.equal(srv.calls[0].method, 'getMe');
    });
});

describe('Nhóm Zalo vận hành trong hàng đợi thông báo', () => {
    it('tắt thiết lập (mặc định): không xếp job zalo, adapter không gửi', async () => {
        const db = fakeDb({settings: {'xeca-khovan.zalo.ops_group': 'zgr-test123'}});
        await queues.enqueueNotify(db, N({action: 'reject'}));
        assert.deepEqual(db.jobs.map(j => j.data.adapter), ['telegram', 'fcm', 'system']);
        assert.deepEqual(await notifier.notifyOne(db, 'zalo', N({action: 'reject'}), bot()), {skipped: 'disabled'});
        assert.equal(srv.calls.length, 0);
        assert.deepEqual(await zalo.enqueueText(db, 'x', {kind: 'admin_alert'}), {skipped: 'disabled'});
        assert.equal(db.jobs.length, 3);
    });

    it('bật: zalo là job riêng trong kv-notify', async () => {
        const db = fakeDb({settings: ON});
        await queues.enqueueNotify(db, N());
        assert.deepEqual(db.jobs.map(j => j.data.adapter), ['telegram', 'fcm', 'system', 'zalo']);
        assert.ok(db.jobs.every(j => j.q === queues.Q.NOTIFY));
    });

    it('important: chỉ loại tin quan trọng; all: như nhóm Telegram', async () => {
        const db = fakeDb({settings: ON});
        assert.deepEqual(await notifier.notifyOne(db, 'zalo', N(), bot()), {skipped: 'filtered'}, 'xác nhận đơn: không quan trọng');
        for (const n of [N({action: 'ingest', step: 2, to_status: 'waiting_confirm'}), N({action: 'reject', to_status: 'rejected', reason: 'hết chỗ'}),
            N({action: 'source_cancel', to_status: 'cancelled'}), N({action: 'stock_in', diff: 2}), N({action: 'stock_in', flags: {expired: 1}}),
            N({action: 'return_to_warehouse', to_status: 'returned'}), N({action: 'pickup_shortage'}),
            N({action: 'sla', sla: 'Quá 4 giờ chưa phân công', targets: ['xeca']})]){
            assert.equal((await notifier.notifyOne(db, 'zalo', n, bot())).sent, 1, n.action);
        }
        db.settings['xeca-khovan.zalo.ops_events'] = 'all';
        assert.equal((await notifier.notifyOne(db, 'zalo', N(), bot())).sent, 1);
    });

    it('chỉ tin vào nhóm Telegram XECA: cảnh báo chỉ cho nhóm kho (targets hub) không gửi Zalo', async () => {
        const db = fakeDb({settings: Object.assign({}, ON, {'xeca-khovan.zalo.ops_events': 'all'})});
        assert.deepEqual(await notifier.notifyOne(db, 'zalo', N({action: 'sla', sla: 'Nhắc xác nhận', targets: ['hub']}), bot()), {skipped: 'filtered'});
    });

    it('cùng nội dung tin Telegram, bỏ định dạng Markdown', async () => {
        const db = fakeDb({settings: ON});
        const tg = tgSpy();
        const n = N({action: 'reject', to_status: 'rejected', reason: 'kho_day', actor: 'nv_kho'});
        await notifier.notifyOne(db, 'telegram', n, tg);
        await notifier.notifyOne(db, 'zalo', n, bot());
        const zText = srv.sends()[0].body.text;
        assert.match(tg.msgs[0].message, /nv\\_kho/, 'Telegram escape Markdown');
        assert.match(zText, /Người thực hiện: nv_kho/);
        assert.equal(zText, tg.msgs[0].message.replace(/\\([_*`[])/g, '$1'));
        assert.equal(srv.sends()[0].body.chat_id, 'zgr-test123');
    });

    it('lỗi Zalo không ảnh hưởng Telegram: notify chạy đủ kênh, Telegram gửi một lần', async () => {
        const db = fakeDb({settings: ON});
        const tg = tgSpy();
        srv.script.sendMessage = [{error_code: 503}, {error_code: 503}, {error_code: 503}];
        const out = await notifier.notify(db, N({action: 'reject', to_status: 'rejected'}), {telegram: tg, zalo: bot(), fcm: {send: async () => ({})}});
        assert.equal(out.telegram.sent, 2, 'nhóm XECA + nhóm kho');
        assert.match(out.zalo.error, /503/);
        assert.equal(tg.msgs.length, 2);
    });

    it('job zalo: lỗi tạm thời ném ra (Bull gửi lại riêng job zalo); lỗi khác không ném, ghi số lỗi', async () => {
        const db = fakeDb({settings: ON});
        srv.script.sendMessage = [{error_code: 408}, {error_code: 408}, {error_code: 408}];
        await assert.rejects(notifier.notifyOne(db, 'zalo', N({action: 'reject'}), bot()), /408/);
        srv.script.sendMessage = [{error_code: 423}];
        const r = await notifier.notifyOne(db, 'zalo', N({action: 'reject'}), bot());
        assert.equal(r.zalo_code, 423);
        assert.equal(db.usage[zalo.monthKey()].failed, 2);
    });

    it('đếm số tin đã gửi trong tháng (tin dài tính mỗi đoạn)', async () => {
        const db = fakeDb({settings: ON});
        await notifier.notifyOne(db, 'zalo', N({action: 'reject'}), bot());
        await zalo.send(db, 'y'.repeat(4500), {provider: bot()});
        assert.equal(db.usage[zalo.monthKey()].sent, 1 + 3);
        assert.equal((await zalo.usage(db)).sent, 4);
    });

    it('429 hết hạn mức: không gửi lại, cảnh báo Quản trị (web + Telegram, không vào Zalo) một lần mỗi ngày', async () => {
        const db = fakeDb({settings: ON});
        srv.script.sendMessage = [{error_code: 429, description: 'Quota exceeded'}, {error_code: 429}];
        const r1 = await zalo.send(db, 'a', {provider: bot()});
        const r2 = await zalo.send(db, 'b', {provider: bot()});
        assert.equal(r1.zalo_code, 429);
        assert.equal(r2.zalo_code, 429);
        assert.equal(srv.sends().length, 2, 'mỗi tin gọi Zalo một lần, không gửi lại');
        assert.equal(db.notices.length, 1, 'cảnh báo web một lần');
        assert.match(db.notices[0], /hết hạn mức tin trong tháng/);
        const key = [...db.kv.keys()].find(k => k.startsWith('kv:alert:zalo_quota_'));
        assert.ok(key.endsWith(zalo.vnDay()));
        assert.equal(db.kv.get(key).ms, 24 * 3600 * 1000);
        assert.equal(db.jobs.length, 0, 'cảnh báo về bot Zalo không xếp vào nhóm Zalo');
        assert.ok(db.usage[zalo.monthKey()].quota_at);
    });

    it('401: cảnh báo Quản trị "mã bot Zalo sai hoặc đã đặt lại", không gửi lại', async () => {
        const db = fakeDb({settings: ON});
        const r = await zalo.send(db, 'a', {provider: new ZaloBot({mode: 'bot', token: 'cu', baseURL: srv.url, logger: silent, min_interval_ms: 0})});
        assert.equal(r.zalo_code, 401);
        assert.equal(srv.sends().length, 1);
        assert.match(db.notices[0], /Mã bot Zalo sai hoặc đã đặt lại/);
    });

    it('cảnh báo Quản trị khác: vào nhóm Zalo bằng job riêng', async () => {
        const db = fakeDb({settings: ON});
        const tg = tgSpy();
        const r = await notifier.alertAdmins(db, {key: 'print_font_missing', text: 'Máy chủ thiếu phông chữ'}, {provider: tg});
        assert.deepEqual(r, {web: 1, telegram: 1, zalo: true});
        assert.equal(db.jobs.length, 1);
        assert.equal(db.jobs[0].data.adapter, 'zalo');
        assert.equal(db.jobs[0].data.n.zalo_kind, 'admin_alert');
        assert.equal((await notifier.notifyOne(db, 'zalo', db.jobs[0].data.n, bot())).sent, 1);
        assert.equal(srv.sends()[0].body.text, '[XECA] Máy chủ thiếu phông chữ');
    });

    it('nhắc quá hạn 15 phút: Telegram như cũ + job zalo jobId cố định (chạy lại không xếp trùng)', async () => {
        const db = fakeDb({settings: ON});
        const tg = tgSpy();
        const out = await handleRemind(db, {notice_id: 'n1', kind: 'escalate'}, {telegram: tg, fcm: {send: async () => ({sent: 0, failed: 0, invalid: []})}});
        assert.equal(out.telegram, true);
        assert.equal(tg.msgs.length, 1);
        assert.equal(db.jobs.length, 1);
        assert.equal(db.jobs[0].opts.jobId, 'kv-zalo-escalate-n1');
        assert.match(db.jobs[0].data.n.zalo_text, /CHƯA XEM sau 15 phút/);
    });

    it('không có Redis: tin dựng sẵn gửi ngay, lỗi không ném ra nơi gọi', async () => {
        const db = fakeDb({settings: ON, redis: false});
        db.hasModel = () => false; // không có provider -> bỏ qua êm
        assert.deepEqual(await zalo.enqueueText(db, 'x', {kind: 'statement'}), {skipped: 'no_provider'});
    });
});
