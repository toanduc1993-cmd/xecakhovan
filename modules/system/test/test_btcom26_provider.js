const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const Btcom26 = require('../providers/btcom26');
const { makeMockBtcom26, item, outlet } = require('../../route/test/mock/btcom26');

/** C3 Việc 1 — provider btcom26: cấu hình, /health, throttle 60/phút, 429/5xx/401 (mock từ OpenAPI). */
describe('btcom26 provider · cấu hình + test()', () => {
    it('get_config đúng khuôn Providers; chưa cấu hình → isConfigured=false, gọi API báo rõ', async () => {
        const cfg = Btcom26.get_config();
        assert.equal(cfg.id, 'btcom26');
        assert.deepEqual(Object.keys(cfg.config_template), ['baseUrl', 'apiKey', 'timeoutMs']);
        assert.equal(cfg.config_template.apiKey, ''); // không hardcode key
        const p = new Btcom26({});
        assert.equal(p.isConfigured(), false);
        await assert.rejects(() => p.health(), /chưa cấu hình/);
    });
    it('test() gọi /health với X-API-Key → ok + data_as_of', async () => {
        const mock = makeMockBtcom26({});
        const r = await mock.provider().test();
        assert.equal(r.ok, true);
        assert.equal(r.data_as_of, '2026-09-07T09:16:34+07:00');
        assert.match(r.message, /Kết nối btcom26 OK.*data_as_of 2026-09-07T09:16:34\+07:00/);
        assert.equal(mock.calls[0].path, '/api/ext/v1/health');
        assert.equal(mock.calls[0].headers['X-API-Key'], 'btc_test');
    });
    it('sai key → 401 → lỗi rõ, fatal, KHÔNG thử lại', async () => {
        const mock = makeMockBtcom26({});
        const p = mock.provider({ apiKey: 'btc_sai' });
        await assert.rejects(() => p.test(), (e) => e.status === 401 && e.code === 'unauthorized' && e.fatal === true && /API key/.test(e.message));
        assert.equal(mock.calls.length, 1);
    });
});

describe('btcom26 provider · outletsStock — tham số + mã hoá', () => {
    it('outlet_codes mảng → CSV; updated_since có "+" → %2B; include_zero=true; page_size ≤ 200; >200 mã → lỗi', async () => {
        const mock = makeMockBtcom26({});
        const p = mock.provider();
        const r = await p.outletsStock({ outlet_codes: ['448710', ' 234020 '], updated_since: '2026-09-07T06:00:00+07:00', include_zero: true, page_size: 999 });
        const c = mock.calls[0];
        assert.equal(c.query.outlet_codes, '448710,234020');
        assert.ok(c.url.includes('updated_since=2026-09-07T06%3A00%3A00%2B07%3A00'), c.url);
        assert.equal(c.query.include_zero, 'true');
        assert.equal(c.query.page_size, '200');
        assert.equal(r.as_of, '2026-09-07T09:56:26+07:00');
        assert.equal(r.outlets[0].outlet_code, '448710');
        assert.equal(r.page.has_more, false);
        await assert.rejects(() => p.outletsStock({ outlet_codes: Array.from({ length: 201 }, (_, i) => String(i)) }), /tối đa 200/);
    });
    it('lỗi 400 invalid_param → ném kèm request_id', async () => {
        const mock = makeMockBtcom26({ stockPages: [] });
        await assert.rejects(() => mock.provider().outletsStock({ cursor: 'c9' }), (e) => e.status === 400 && /request_id=req_400/.test(e.message));
    });
});

describe('btcom26 provider · throttle 60/phút (thời gian giả lập)', () => {
    it('61 request liên tiếp → request 61 phải chờ tới khi cửa sổ 60s trôi; không vượt 60/phút', async () => {
        const mock = makeMockBtcom26({});
        let now = 1000000;
        const sleeps = [];
        const p = mock.provider({ _now: () => now, _sleep: async (ms) => { sleeps.push(ms); now += ms; } });
        for (let i = 0; i < 61; i++) await p.health();
        assert.equal(mock.calls.length, 61);
        assert.equal(sleeps.length, 1);          // chỉ request 61 phải chờ
        assert.ok(sleeps[0] >= 59000 && sleeps[0] <= 60000, 'chờ ~60s: ' + sleeps[0]);
        // Trong bất kỳ cửa sổ 60s nào ≤ 60 request
        const ts = p._sent;
        assert.ok(ts.length <= 60);
    });
});

describe('btcom26 provider · 429 / 5xx / mạng', () => {
    it('429 kèm RateLimit-Reset=2 → chờ 2s rồi gọi lại và thành công', async () => {
        const mock = makeMockBtcom26({ scenario: { fail: [{ at: 1, status: 429, once: true, reset: 2 }] } });
        const sleeps = [];
        const p = mock.provider({ _sleep: async (ms) => { sleeps.push(ms); } });
        const r = await p.outletsStock({});
        assert.equal(r.outlets.length, 1);
        assert.ok(sleeps.includes(2000), 'chờ đúng RateLimit-Reset: ' + JSON.stringify(sleeps));
        assert.equal(p.lastRateLimit.limit, 60);
    });
    it('429 quá 3 lần → dừng với lỗi rate_limited', async () => {
        const mock = makeMockBtcom26({ scenario: { fail: [1, 2, 3, 4].map((at) => ({ at, status: 429, reset: 1 })) } });
        // mock: mỗi lần gọi lại là stockCalls tăng → 4 lần 429 liên tiếp
        await assert.rejects(() => mock.provider().outletsStock({}), (e) => e.code === 'rate_limited');
    });
    it('500 internal → thử lại (retryDelay) tối đa 3 lần rồi ném kèm request_id', async () => {
        const mock = makeMockBtcom26({ scenario: { fail: [{ at: 1, status: 500, once: true, request_id: 'req_x1' }] } });
        const r = await mock.provider().outletsStock({});
        assert.equal(r.outlets.length, 1); // lần 2 thành công
        const always = makeMockBtcom26({ scenario: { fail: [1, 2, 3, 4].map((at) => ({ at, status: 500, request_id: 'req_x2' })) } });
        await assert.rejects(() => always.provider().outletsStock({}), (e) => e.status === 500 && e.request_id === 'req_x2' && /req_x2/.test(e.message));
    });
    it('lỗi mạng (throw) → thử lại rồi ném code network', async () => {
        const p = new Btcom26({ baseUrl: 'https://x', apiKey: 'k', _http: async () => { throw new Error('ECONNRESET'); }, _sleep: async () => {}, _retryDelayMs: 0 });
        await assert.rejects(() => p.health(), (e) => e.code === 'network');
    });
    it('mock: outlet()/item() dựng dữ liệu đúng schema (qty âm → has_shortage)', () => {
        const o = outlet('448710', [item({ sku: 'A', qty: -3 })]);
        assert.equal(o.has_shortage, true);
        assert.equal(o.items[0].external_sku, null);
    });
});

/* ===================== Bug 504 · hồ sơ retry 'interactive' (gọi theo nhu cầu trong request HTTP) ===================== */
describe('btcom26 provider · profile interactive — ≤12s, không ngủ 60s', () => {
    it('500 liên tiếp → thử lại 1 lần sau 2s rồi ném upstream_unavailable + request_id (tổng chờ 2s, không 60s×3)', async () => {
        const mock = makeMockBtcom26({ scenario: { fail: [1, 2, 3, 4].map((at) => ({ at, status: 500, request_id: 'req_i500' })) } });
        const sleeps = [];
        const p = mock.provider({ _sleep: async (ms) => { sleeps.push(ms); } });
        await assert.rejects(() => p.outletsStock({ outlet_codes: ['445250'] }, { profile: 'interactive' }), (e) => e.code === 'upstream_unavailable' && e.status === 500 && e.request_id === 'req_i500');
        assert.deepEqual(sleeps, [2000]);
        assert.equal(mock.calls.filter((c) => c.path.endsWith('/outlets/stock')).length, 2);
        // batch (mặc định) vẫn hành vi cũ: 3 lần chờ 60s (test ở trên dùng _retryDelayMs=0 — kiểm số lần gọi)
        const b = makeMockBtcom26({ scenario: { fail: [1, 2, 3, 4].map((at) => ({ at, status: 500 })) } });
        await assert.rejects(() => b.provider().outletsStock({}), (e) => e.status === 500);
        assert.equal(b.calls.filter((c) => c.path.endsWith('/outlets/stock')).length, 4);
    });
    it('429 Reset=3 → chờ 3s rồi gọi lại thành công; Reset=45 → ném ngay rate_limited kèm reset_sec, không chờ', async () => {
        const ok = makeMockBtcom26({ scenario: { fail: [{ at: 1, status: 429, once: true, reset: 3 }] } });
        const sleeps = [];
        const r = await ok.provider({ _sleep: async (ms) => { sleeps.push(ms); } }).outletsStock({}, { profile: 'interactive' });
        assert.equal(r.outlets.length, 1);
        assert.deepEqual(sleeps, [3000]);
        const long = makeMockBtcom26({ scenario: { fail: [{ at: 1, status: 429, once: true, reset: 45 }] } });
        const sl2 = [];
        await assert.rejects(() => long.provider({ _sleep: async (ms) => { sl2.push(ms); } }).outletsStock({}, { profile: 'interactive' }), (e) => e.code === 'rate_limited' && e.reset_sec === 45);
        assert.deepEqual(sl2, []);
    });
    it('vượt ngân sách 12s (đồng hồ giả) → ném code timeout; timeout mỗi lần gọi ≤ 8s', async () => {
        let now = 0;
        const timeouts = [];
        const mock = makeMockBtcom26({ scenario: { fail: [1, 2, 3].map((at) => ({ at, status: 500 })) } });
        const p = mock.provider({ _now: () => now, _sleep: async (ms) => { now += ms; } });
        const orig = p._http; p._http = async (u, c) => { timeouts.push(c.timeout); now += 6000; return orig(u, c); }; // mỗi lần gọi mất 6s
        await assert.rejects(() => p.outletsStock({}, { profile: 'interactive' }), (e) => e.code === 'timeout' || e.code === 'upstream_unavailable');
        assert.ok(now <= 12000 + 6000, 'không vượt xa ngân sách: ' + now);
        assert.ok(timeouts.every((t) => t <= 8000), JSON.stringify(timeouts));
    });
    it('test() dùng hồ sơ interactive: mạng hỏng → lỗi sau 1 lần thử lại (2s), không treo 60s', async () => {
        const sleeps = [];
        const p = new Btcom26({ baseUrl: 'https://x', apiKey: 'k', _http: async () => { const e = new Error('connect ETIMEDOUT'); e.code = 'ETIMEDOUT'; throw e; }, _sleep: async (ms) => { sleeps.push(ms); } });
        await assert.rejects(() => p.test(), (e) => e.code === 'upstream_unavailable' && /ETIMEDOUT/.test(e.message));
        assert.deepEqual(sleeps, [2000]);
    });
    it('lỗi mạng (throw) interactive → 1 lần thử lại rồi upstream_unavailable (cause), không ném code network', async () => {
        const sleeps = [];
        let n = 0;
        const p = new Btcom26({ baseUrl: 'https://x', apiKey: 'k', _http: async () => { n += 1; const e = new Error('getaddrinfo ENOTFOUND btcom2026.lab.liberico.com.vn'); e.code = 'ENOTFOUND'; throw e; }, _sleep: async (ms) => { sleeps.push(ms); } });
        await assert.rejects(() => p.health({ profile: 'interactive' }), (e) => e.code === 'upstream_unavailable' && e.cause === 'ENOTFOUND' && /ENOTFOUND/.test(e.message));
        assert.equal(n, 2);
        assert.deepEqual(sleeps, [2000]);
    });
});
