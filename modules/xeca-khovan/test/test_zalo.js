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
function fakeDb({settings = {}, redis = true, data = null, sp = null} = {}){
    const db = {settings: Object.assign({}, settings), usage: {}, notices: [], jobs: [], kv: new Map(), data};
    db.app = {logger: silent};
    if (sp){
        db.hasModel = name => name === 'sys.service.provider';
        db.getModel = () => sp.model;
    }
    db.pool = {query: async (sql, params = []) => {
        if (sp && /FROM sys_service_provider WHERE id = \$1/.test(sql)){
            const r = sp.records[params[0]];
            return {rowCount: r ? 1 : 0, rows: r ? [{updated_at: r.updated_at}] : []};
        }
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
        // Mẫu 'basic' (lib/zalo-basic.js): yêu cầu + kho, dòng hàng, mốc mới nhất của thao tác, dòng của mốc.
        if (/FROM kv_request r LEFT JOIN kv_hub h/.test(sql)) return {rows: db.data ? [db.data.req] : []};
        if (/FROM kv_request_line WHERE request/.test(sql)) return {rows: db.data ? db.data.lines : []};
        if (/FROM kv_checkpoint WHERE request = \$1 AND action = \$2/.test(sql)){
            db.cpAction = params[1];
            return {rows: db.data && db.data.cp ? [db.data.cp] : []};
        }
        if (/FROM kv_checkpoint_line WHERE checkpoint/.test(sql)) return {rows: db.data ? db.data.cpLines || [] : []};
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
/**
 * System → Service Providers giả: bản ghi {updated_at, config} theo id, và get_provider(id, force) giữ bản đã nạp trong bộ nhớ
 * như lõi (chỉ nạp lại khi force). Không phát tin "model:change": tiến trình không biết bản ghi vừa đổi.
 */
function fakeSP(records){
    const sp = {records, cache: {}, loads: 0};
    sp.model = {async get_provider(id, force){
        if (!sp.cache[id] || force){
            const r = sp.records[id];
            if (!r) return null;
            sp.loads++;
            sp.cache[id] = new ZaloBot(Object.assign({logger: silent, min_interval_ms: 0, retry_delay_ms: 1}, r.config));
        }
        return sp.cache[id];
    }};
    return sp;
}
const at = min => new Date(Date.UTC(2026, 11, 22, 1, min));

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

describe("Chế độ 'basic' (mặc định): mẫu tin riêng, chỉ yêu cầu mới / sửa và xác nhận của đối tác", () => {
    const BASIC = Object.assign({}, ON, {'xeca-khovan.zalo.ops_events': 'basic'});
    // Đơn chặng 1: 2 mặt hàng, 3 dòng (2 dòng cùng mặt hàng A). Có tên / SĐT người nhận trong dữ liệu — không được lọt vào tin.
    const L1 = [
        {id: 'l1', product_code: 'A', qty: '10', weight: '25', unit_weight: '2.5', qty_box: '2', box_group: null},
        {id: 'l2', product_code: 'A', qty: '4', weight: '10', unit_weight: '2.5', qty_box: '1', box_group: null},
        {id: 'l3', product_code: 'B', qty: '6.5', weight: '13', unit_weight: '2', qty_box: '1.5', box_group: null},
    ];
    const REQ1 = {id: 'r1', code: 'KV1-261222-00001', leg: 1, pickup: {name: 'Kho tổng BTCOM', address: 'Hà Nội'},
        drop_point: {name: 'Kho Sao Nghệ', address: 'Nghi Lộc', contact: 'Chị Lan 0911222333'}, requested_date: '2026-12-24',
        total_weight: '48', hub_name: 'Kho Nghi Lộc', partner: 'Sao Nghệ', receiver_name: 'Nguyễn Văn A', receiver_phone: '0988777666'};
    const REQ2 = Object.assign({}, REQ1, {code: 'KV2-261222-00002', leg: 2, pickup: {name: 'Kho Nghi Lộc'},
        drop_point: {name: 'Bưu điện Nghi Lộc', address: 'Quán Hành, Nghi Lộc', contact: 'Chị Lan 0911222333'}});
    // 08:15 23/12/2026 giờ Việt Nam
    const AT = '2026-12-23T01:15:00.000Z';
    const text = async (settings, data, n) => {
        const db = fakeDb({settings: Object.assign({}, BASIC, settings), data});
        const r = await notifier.notifyOne(db, 'zalo', n, bot());
        return {r, db, sent: srv.sends().map(c => c.body.text)};
    };
    const noPII = t => { assert.doesNotMatch(t, /Lan|0911222333|Nguyễn Văn A|0988777666/); };

    it('không đặt ops_events: mặc định basic', async () => {
        assert.equal((await zalo.config(fakeDb({settings: {'xeca-khovan.zalo.enabled': 'true', 'xeca-khovan.zalo.ops_group': 'zgr-1'}}))).events, 'basic');
        assert.equal(zalo.eventsOf('ALL'), 'all');
        assert.equal(zalo.eventsOf('lạ'), 'basic');
    });

    it('yêu cầu mới chặng 1, có số kiện (bật số kiện)', async () => {
        const {sent} = await text({'xeca-khovan.packs.enabled': 'true'}, {req: REQ1, lines: L1}, N({action: 'ingest', step: 2, to_status: 'waiting_confirm', actor: 'lilog'}));
        assert.equal(sent[0], [
            '[XECA] Yêu cầu mới từ BTCOM — KV1-261222-00001',
            'Chặng 1: Kho tổng BTCOM → Kho Nghi Lộc',
            'Số kiện: 4,5 · Khối lượng: 48 kg',
            'Ngày cần đi: 24/12/2026',
        ].join('\n'));
        noPII(sent[0]);
    });

    it('yêu cầu mới chặng 1, không có số kiện: tổng số lượng · số mặt hàng', async () => {
        // Tắt số kiện -> không dùng số kiện dù Lilog có.
        const off = await text({}, {req: REQ1, lines: L1}, N({action: 'ingest', step: 2}));
        assert.equal(off.sent[0].split('\n')[2], '20,5 đơn vị · 2 mặt hàng · Khối lượng: 48 kg');
        // Bật nhưng một dòng Lilog chưa có số kiện -> cũng không dùng.
        srv.reset();
        const miss = await text({'xeca-khovan.packs.enabled': 'true'}, {req: REQ1, lines: [L1[0], Object.assign({}, L1[2], {qty_box: null})]},
            N({action: 'ingest', step: 2}));
        assert.equal(miss.sent[0].split('\n')[2], '16,5 đơn vị · 2 mặt hàng · Khối lượng: 48 kg');
    });

    it('yêu cầu mới chặng 2: kho trung chuyển → bưu điện (địa chỉ), không người nhận', async () => {
        const lines = [{id: 'k1', product_code: 'A', qty: '3', weight: '7.5', qty_box: '1', box_group: 'g1'},
            {id: 'k2', product_code: 'A', qty: '2', weight: '5', qty_box: '1', box_group: 'g1'}];
        const {sent} = await text({'xeca-khovan.packs.enabled': 'true'}, {req: Object.assign({}, REQ2, {total_weight: '12.5'}), lines},
            N({action: 'ingest', step: 14, code: REQ2.code}));
        assert.equal(sent[0], [
            '[XECA] Yêu cầu mới từ BTCOM — KV2-261222-00002',
            'Chặng 2: Kho Nghi Lộc → Bưu điện Nghi Lộc (Quán Hành, Nghi Lộc)',
            'Số kiện: 1 · Khối lượng: 12,5 kg',
            'Ngày cần đi: 24/12/2026',
        ].join('\n'), 'hai dòng lô cùng dòng phiếu: số kiện tính một lần');
        noPII(sent[0]);
    });

    it('đơn BTCOM sửa rồi gửi lại: "Yêu cầu SỬA từ BTCOM"', async () => {
        const {sent} = await text({}, {req: REQ1, lines: L1}, N({action: 'source_update', step: 1}));
        assert.match(sent[0], /^\[XECA\] Yêu cầu SỬA từ BTCOM — KV1-261222-00001\nChặng 1: /);
    });

    it('b9 nhận hàng tại bến: một dòng, tên đối tác theo kho, giờ thao tác giờ Việt Nam', async () => {
        const {sent, db} = await text({}, {req: REQ1, lines: L1, cp: {id: 'c9', at: AT, meta: {}}}, N({action: 'receive_handover', step: 9, diff: 1}));
        assert.equal(sent[0], '[XECA] KV1-261222-00001 — Sao Nghệ ĐÃ NHẬN HÀNG tại bến · 08:15 23/12/2026');
        assert.equal(db.cpAction, 'receive_handover');
    });

    it('b12 nhập kho: kg thực nhập; có thiếu / hỏng / hết hạn thì "· có chênh lệch"', async () => {
        const cp = {id: 'c12', at: AT, meta: {}};
        const cpLines = [{request_line: 'l1', qty: '10'}, {request_line: 'l2', qty: '3'}, {request_line: 'l3', qty: '0'}];
        const ok = await text({}, {req: REQ1, lines: L1, cp, cpLines}, N({action: 'stock_in', step: 12, to_status: 'stocked'}));
        assert.equal(ok.sent[0], '[XECA] KV1-261222-00001 — Sao Nghệ ĐÃ NHẬP KHO · 32,5 kg · 08:15 23/12/2026');
        for (const extra of [{diff: 1}, {flags: {damaged: 1}}, {flags: {expired: 2}}]){
            srv.reset();
            const r = await text({}, {req: REQ1, lines: L1, cp, cpLines}, N(Object.assign({action: 'stock_in', step: 12}, extra)));
            assert.equal(r.sent[0], '[XECA] KV1-261222-00001 — Sao Nghệ ĐÃ NHẬP KHO · 32,5 kg · 08:15 23/12/2026 · có chênh lệch');
        }
    });

    it('b18 giao bưu điện: số kiện đếm (bật số kiện) hoặc số lượng', async () => {
        const cpLines = [{request_line: 'k1', qty: '3'}, {request_line: 'k2', qty: '2'}];
        const withPacks = await text({'xeca-khovan.packs.enabled': 'true'},
            {req: REQ2, lines: [], cp: {id: 'c18', at: AT, meta: {packs: {received: 2}}}, cpLines}, N({action: 'deliver', step: 18, code: REQ2.code}));
        assert.equal(withPacks.sent[0], '[XECA] KV2-261222-00002 — Sao Nghệ ĐÃ GIAO BƯU ĐIỆN Bưu điện Nghi Lộc · 2 kiện · 08:15 23/12/2026');
        srv.reset();
        const noPacks = await text({}, {req: REQ2, lines: [], cp: {id: 'c18', at: AT, meta: {packs: {received: 2}}}, cpLines},
            N({action: 'deliver', step: 18}));
        assert.equal(noPacks.sent[0], '[XECA] KV2-261222-00002 — Sao Nghệ ĐÃ GIAO BƯU ĐIỆN Bưu điện Nghi Lộc · 5 đơn vị · 08:15 23/12/2026');
        noPII(noPacks.sent[0]);
    });

    it('việc không suôn sẻ: từ chối (lý do), giao không được (lý do), trả hàng về kho', async () => {
        const data = {req: REQ2, lines: [], cp: {id: 'cx', at: AT, meta: {}}};
        const cases = [
            [N({action: 'reject', step: 15, to_status: 'rejected', reason: 'Kho đầy'}), '[XECA] KV2-261222-00002 — Sao Nghệ TỪ CHỐI yêu cầu · Lý do: Kho đầy · 08:15 23/12/2026'],
            [N({action: 'delivery_failed', step: 18, reason: 'Bưu điện đóng cửa'}), '[XECA] KV2-261222-00002 — Sao Nghệ GIAO BƯU ĐIỆN KHÔNG ĐƯỢC · Lý do: Bưu điện đóng cửa · 08:15 23/12/2026'],
            [N({action: 'return_to_warehouse', to_status: 'returned'}), '[XECA] KV2-261222-00002 — Sao Nghệ TRẢ HÀNG VỀ KHO · 08:15 23/12/2026'],
            [N({action: 'reject', step: 3, to_status: 'rejected'}), '[XECA] KV2-261222-00002 — Sao Nghệ TỪ CHỐI yêu cầu · Lý do: (không ghi) · 08:15 23/12/2026'],
        ];
        for (const [n, want] of cases){
            srv.reset();
            assert.equal((await text({}, data, n)).sent[0], want, n.action);
        }
    });

    it('ở basic không tin nào khác tới Zalo (đổi trạng thái khác, SLA, nhắc, bảng kê, cảnh báo Quản trị); Telegram không đổi', async () => {
        const db = fakeDb({settings: BASIC, data: {req: REQ1, lines: L1, cp: {id: 'c', at: AT, meta: {}}}});
        const others = ['confirm', 'schedule', 'assign_hn', 'accept_hn', 'pick_up', 'report_pickup_diff', 'pickup_shortage', 'pickup_empty',
            'lilog_shipped', 'lilog_adjusted', 'lilog_shortage_declined', 'source_cancel', 'start_transit', 'print_px', 'ship', 'complete',
            'archive', 'add_note', 'set_receiver', 'report_weight_diff', 'sla', 'outbox_dead'];
        for (const action of others){
            assert.deepEqual(await notifier.notifyOne(db, 'zalo', N({action, diff: 3, flags: {expired: 1}, sla: 'x', targets: ['xeca']}), bot()),
                {skipped: 'filtered'}, action);
        }
        assert.equal(srv.calls.length, 0);
        // Tin dựng sẵn: không xếp job Zalo.
        for (const kind of ['escalate', 'ops_remind', 'statement', 'admin_alert']){
            assert.deepEqual(await zalo.enqueueText(db, 'x', {kind}), {skipped: 'filtered'}, kind);
        }
        const tg = tgSpy();
        assert.deepEqual(await notifier.alertAdmins(db, {key: 'k_basic', text: 'Cảnh báo'}, {provider: tg}), {web: 1, telegram: 1});
        assert.equal(db.jobs.length, 0);
        // Telegram: vẫn formatMessage như cũ.
        await notifier.notifyOne(db, 'telegram', N({action: 'stock_in', step: 12}), tg);
        assert.match(tg.msgs[1].message, /^\\\[XECA Kho vận\] KV1-9\nĐã nhập kho trung chuyển/, 'formatMessage, escape Markdown');
    });
});

describe('Lưu mã bot / đổi mode ở Service Providers: có hiệu lực ngay, không khởi động lại', () => {
    it('mode log → bot → mã cũ: lần gửi sau dùng ngay bản ghi mới, dù tiến trình không nhận tin Redis', async () => {
        const sp = fakeSP({'xeca-zalo-bot': {updated_at: at(0), config: {mode: 'log', token: '', baseURL: srv.url}}});
        const db = fakeDb({settings: ON, sp});
        assert.equal((await zalo.send(db, 'tin 1')).mode, 'log');
        assert.equal(srv.calls.length, 0, 'mode=log: không gọi Zalo');
        // Quản trị dán mã bot, chọn mode=bot, bấm lưu: lõi ghi updated_at mới.
        sp.records['xeca-zalo-bot'] = {updated_at: at(5), config: {mode: 'bot', token: TOKEN, baseURL: srv.url}};
        assert.equal((await zalo.bot(db)).bot.opts.mode, 'bot', 'màn Quản trị (trạng thái, Gửi tin thử) thấy ngay mode=bot');
        assert.equal((await notifier.notifyOne(db, 'zalo', {zalo_text: 'tin 2', zalo_kind: 'admin_alert'})).sent, 1, 'job hàng đợi');
        assert.equal(srv.sends()[0].body.text, 'tin 2');
        // Đặt lại mã bot trên Zalo Bot Creator nhưng lưu nhầm mã cũ: lần gửi sau báo 401 ngay.
        sp.records['xeca-zalo-bot'] = {updated_at: at(10), config: {mode: 'bot', token: 'ma-cu', baseURL: srv.url}};
        assert.equal((await zalo.send(db, 'tin 3')).zalo_code, 401);
        // Lưu lại mã đúng: gửi được.
        sp.records['xeca-zalo-bot'] = {updated_at: at(12), config: {mode: 'bot', token: TOKEN, baseURL: srv.url}};
        assert.equal((await zalo.send(db, 'tin 4')).sent, 1);
    });

    it('bản ghi không đổi: không nạp lại mỗi tin', async () => {
        const sp = fakeSP({'xeca-zalo-bot': {updated_at: at(20), config: {mode: 'bot', token: TOKEN, baseURL: srv.url}}});
        const db = fakeDb({settings: ON, sp});
        for (const t of ['a', 'b', 'c']) assert.equal((await zalo.send(db, t)).sent, 1);
        assert.equal(sp.loads, 1);
    });

    it('chưa có bản ghi provider: bỏ qua êm, không ném lỗi', async () => {
        const db = fakeDb({settings: ON, sp: fakeSP({})});
        assert.deepEqual(await zalo.send(db, 'x'), {skipped: 'no_provider'});
    });
});

describe('Telegram KHÔNG cấu hình (như bản chính thức): tin Zalo vẫn đủ, cảnh báo Quản trị vẫn tới qua web', () => {
    // Nhóm Telegram '-' (chưa đặt), không có bản ghi provider 'telegram'; chỉ có xeca-zalo-bot.
    const NO_TG = Object.assign({}, ON, {'xeca-khovan.telegram.ops_group': '-', 'xeca-khovan.zalo.ops_events': 'all'});
    const spBot = () => fakeSP({'xeca-zalo-bot': {updated_at: at(30), config: {mode: 'bot', token: TOKEN, baseURL: srv.url}}});

    it('tin đổi trạng thái: job telegram bỏ qua êm, job zalo gửi', async () => {
        const db = fakeDb({settings: NO_TG, sp: spBot()});
        const n = N({action: 'reject', to_status: 'rejected', reason: 'hết chỗ'});
        await queues.enqueueNotify(db, n);
        const jobs = db.jobs.filter(j => ['telegram', 'zalo'].includes(j.data.adapter));
        assert.deepEqual(jobs.map(j => j.data.adapter), ['telegram', 'zalo']);
        const tg = await notifier.notifyOne(db, 'telegram', jobs[0].data.n);
        assert.ok(!tg || !tg.sent, 'không gửi Telegram, không ném lỗi');
        assert.equal((await notifier.notifyOne(db, 'zalo', jobs[1].data.n)).sent, 1);
        assert.equal(srv.sends().length, 1);
    });

    it('cảnh báo Quản trị: chuông web + nhóm Zalo, Telegram 0', async () => {
        const db = fakeDb({settings: NO_TG, sp: spBot()});
        const r = await notifier.alertAdmins(db, {key: 'print_font_missing_notg', text: 'Máy chủ thiếu phông chữ'});
        assert.deepEqual(r, {web: 1, telegram: 0, zalo: true});
        assert.equal(db.notices[0], '[XECA] Máy chủ thiếu phông chữ');
        assert.equal((await notifier.notifyOne(db, 'zalo', db.jobs[0].data.n)).sent, 1);
    });

    it('429 / 401 của bot Zalo: cảnh báo Quản trị vẫn tới qua web', async () => {
        const db = fakeDb({settings: NO_TG, sp: spBot()});
        srv.script.sendMessage = [{error_code: 429}];
        assert.equal((await zalo.send(db, 'a')).zalo_code, 429);
        assert.match(db.notices[0], /hết hạn mức tin trong tháng/);
        const db2 = fakeDb({settings: NO_TG, sp: fakeSP({'xeca-zalo-bot': {updated_at: at(31), config: {mode: 'bot', token: 'sai', baseURL: srv.url}}})});
        await zalo.send(db2, 'b');
        assert.match(db2.notices[0], /Mã bot Zalo sai hoặc đã đặt lại/);
    });

    it('nhắc quá hạn 15 phút và chốt bảng kê: vẫn xếp tin Zalo', async () => {
        const db = fakeDb({settings: NO_TG, sp: spBot()});
        const out = await handleRemind(db, {notice_id: 'n1', kind: 'escalate'}, {fcm: {send: async () => ({sent: 0, failed: 0, invalid: []})}});
        assert.equal(out.telegram, false);
        const st = {id: 'st1', relation: 'xeca_partner', party: 'Sao Nghệ', party_name: 'Sao Nghệ', period: '2026-11', total: 1250000,
            closed_at: new Date()};
        assert.deepEqual(await notifier.notifyStatementClosed(db, st), {skipped: true}, 'Telegram bỏ qua');
        assert.deepEqual(db.jobs.map(j => j.data.n.zalo_kind), ['escalate', 'statement']);
        for (const j of db.jobs) assert.equal((await notifier.notifyOne(db, 'zalo', j.data.n)).sent, 1);
        assert.match(srv.sends()[1].body.text, /Đã chốt bảng kê XECA – đối tác · Sao Nghệ/);
    });
});
