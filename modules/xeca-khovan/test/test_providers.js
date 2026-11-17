const {describe, it} = require('node:test');
const assert = require('node:assert/strict');
const LilogProvider = require('../providers/lilog-btcom');
const outbox = require('../lib/outbox');
const {notify} = require('../lib/notifier');

const silent = {info(){}, warn(){}, error(){}, debug(){}};
const ENV = {event_id: '5b1f0c7e-8d8e-4a53-9c1e-2f6a3b9d0a11', event_type: 'transport_request.accepted', payload: {}};

describe('Provider xeca-lilog-btcom', () => {
    it('should expose provider metadata for System → Service Providers', () => {
        const cfg = LilogProvider.get_config();
        assert.equal(cfg.id, 'xeca-lilog-btcom');
        assert.deepEqual(Object.keys(cfg.config_template).sort(), ['mode', 'timeoutMs', 'token', 'url']);
    });

    it('should only log in mode=log', async () => {
        let called = false;
        const p = new LilogProvider({mode: 'log', logger: silent, _http: {post: async () => { called = true; }}});
        assert.deepEqual(await p.send_event(ENV), {sent: true, mode: 'log'});
        assert.equal(called, false);
    });

    it('should POST with bearer token and Idempotency-Key = event_id in mode=http', async () => {
        const calls = [];
        const http = {post: async (url, body, opts) => { calls.push({url, body, opts}); return {status: 202}; }};
        const p = new LilogProvider({mode: 'http', url: 'https://lilog.test/api/v2/xeca/events', token: 't0k', logger: silent, _http: http});
        const r = await p.send_event(ENV);
        assert.equal(r.status, 202);
        assert.equal(calls[0].opts.headers.Authorization, 'Bearer t0k');
        assert.equal(calls[0].opts.headers['Idempotency-Key'], ENV.event_id);
        assert.equal(calls[0].body, ENV);
    });

    it('should throw on non-2xx so the queue retries', async () => {
        const p = new LilogProvider({mode: 'http', url: 'u', token: 't', logger: silent, _http: {post: async () => ({status: 503})}});
        await assert.rejects(p.send_event(ENV), /HTTP 503/);
    });

    it('should refuse http mode without url/token', async () => {
        const p = new LilogProvider({mode: 'http', logger: silent});
        assert.equal(p.isConfigured(), false);
        await assert.rejects(p.send_event(ENV), /chưa cấu hình/);
        await assert.rejects(p.test(), /Chưa cấu hình/);
    });

    // SPEC-ycbs01 §13: nút Test trước đây báo Ok mà không gọi Lilog.
    it('should call Lilog with the token on Test and explain each failure', async () => {
        const get = status => ({calls: [], async get(url, opts){ this.calls.push({url, opts}); return {status}; }});
        const ok = get(400);
        const p = new LilogProvider({mode: 'http', url: 'https://lilog/integ/xeca/xecakv/events', token: 't0k', logger: silent, _http: ok});
        assert.match((await p.test()).message, /token đúng/);
        assert.equal(ok.calls[0].url, 'https://lilog/integ/xeca/xecakv/stock');
        assert.equal(ok.calls[0].opts.headers.Authorization, 'Bearer t0k');
        for (const [status, re] of [[401, /từ chối token/], [404, /Không thấy endpoint/], [502, /HTTP 502/]]){
            const q = new LilogProvider({mode: 'http', url: 'u/events', token: 't', logger: silent, _http: get(status)});
            await assert.rejects(q.test(), re);
        }
        const logMode = new LilogProvider({mode: 'log', logger: silent});
        assert.match((await logMode.test()).message, /KHÔNG gửi/);
    });
});

/** db giả: chỉ đủ các câu SQL mà outbox.send / notifier dùng. */
function fakeDb(rows, settings = {}){
    const updates = [];
    return {
        updates,
        app: {logger: silent},
        hasModel: () => false,
        pool: {query: async (sql, params) => {
            if (sql.startsWith('SELECT * FROM kv_outbox')) return {rowCount: rows.length, rows};
            if (sql.startsWith('SELECT 1 FROM kv_outbox')) return {rowCount: 0, rows: []};
            if (sql.startsWith('SELECT _value FROM res_setting')){
                const v = settings[params[0]];
                return {rowCount: v ? 1 : 0, rows: v ? [{_value: v}] : []};
            }
            updates.push({sql, params});
            return {rowCount: 1, rows: []};
        }},
    };
}

describe('Outbox gửi qua provider', () => {
    const row = {id: 'o1', request: 'r1', seq: 1, status: 'pending', payload: ENV};

    it('should fail with PROVIDER_NOT_CONFIGURED instead of silently marking sent', async () => {
        const db = fakeDb([row]);
        await assert.rejects(outbox.send(db, 'o1'), e => e.code === 'PROVIDER_NOT_CONFIGURED');
        assert.ok(db.updates.every(u => !/status = 'sent'/.test(u.sql)));
        assert.ok(db.updates.some(u => /attempts = attempts \+ 1, last_error/.test(u.sql)));
    });

    it('should mark sent after the provider accepts the event', async () => {
        const db = fakeDb([row]);
        const sent = [];
        const r = await outbox.send(db, 'o1', {provider: {send_event: async e => { sent.push(e); }}});
        assert.equal(r.sent, true);
        assert.equal(sent[0], ENV);
        assert.ok(db.updates.some(u => /SET status = \$2/.test(u.sql) && u.params.includes('sent')));
    });

    it('should mark logged (not sent) when the provider is in log mode — nothing reached Lilog', async () => {
        const db = fakeDb([row]);
        const r = await outbox.send(db, 'o1', {provider: {send_event: async () => ({sent: true, mode: 'log'})}});
        assert.equal(r.sent, false);
        assert.equal(r.status, 'logged');
        assert.ok(db.updates.some(u => u.params && u.params.includes('logged')));
    });
});

describe('Outbox sweep', () => {
    it('should re-enqueue stale pending rows with a per-window jobId', async () => {
        const {sweepOutbox} = require('../worker');
        const db = {pool: {query: async sql => (/status = 'pending'/.test(sql) ? {rows: [{id: 'a'}, {id: 'b'}]} : {rows: []})}};
        const jobs = [];
        const n = await sweepOutbox(db, async (d, id, jobId) => { jobs.push([id, jobId]); }, 240000);
        assert.equal(n, 2);
        assert.deepEqual(jobs, [['a', 'kv-outbox-a-sweep-2'], ['b', 'kv-outbox-b-sweep-2']]);
    });
});

describe('Notifier qua provider telegram', () => {
    it('should send escaped Markdown to the ops group', async () => {
        const db = fakeDb([], {'xeca-khovan.telegram.ops_group': '-100123'});
        const msgs = [];
        const out = await notify(db, {code: 'KV1-1', step: 7, to_status: 'picked_up', actor: 'hn_drv', diff: 0},
            {telegram: {send: async m => { msgs.push(m); }}});
        assert.equal(out.telegram.sent, 1, 'chỉ nhóm vận hành XECA (yêu cầu không có kho trung chuyển)');
        assert.equal(msgs[0].channel_id, '-100123');
        assert.match(msgs[0].message, /hn\\_drv/);
    });

    it('should skip when ops group is not configured', async () => {
        const db = fakeDb([]);
        const out = await notify(db, {code: 'KV1-1', step: 7, to_status: 'picked_up', actor: 'x', diff: 0}, {telegram: {send: async () => {}}});
        assert.equal(out.telegram.skipped, true);
    });
});
