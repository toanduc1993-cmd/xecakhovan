const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const live = require('../lib/vnpost_stock_live');
const RtMobile = require('../models/rt.mobile');
const RtCustomerExt = require('../models/rt.customer.ext');
const { makeMockBtcom26, item, outlet } = require('./mock/btcom26');

/** C3 (thiết kế lại) — tồn VNPOST gọi theo nhu cầu: proxy không trạng thái + đệm bộ nhớ 5'. */
const logger = { info() {}, debug() {}, warn() {}, error() {} };
const dom = (d, f, op) => ((d || []).filter(Array.isArray).find((x) => x[0] === f && (!op || x[1] === op)) || [])[2];
function baseDb(models = {}) {
    return { pool: {}, app: { logger, getContext: () => ({}) }, getModel: (n) => { if (!models[n]) throw new Error('no ' + n); const mm = models[n]; if (!mm.columns) mm.columns = []; if (!mm.tableName) mm.tableName = n.replace(/\./g, '_'); return mm; } };
}
const EXTS = [{ customer: 11, external_code: '448710' }, { customer: 12, external_code: '234020' }, { customer: 13, external_code: null }, { customer: 14, external_code: '12' }];
function extDb(extra = {}) {
    return baseDb(Object.assign({ 'rt.customer.ext': { search: async (d) => { const ids = dom(d, 'customer', 'IN'); return EXTS.filter((e) => ids.includes(e.customer)); } } }, extra));
}
const P1 = { as_of: '2026-09-07T08:10:00+07:00', outlets: [outlet('448710', [item({ sku: 'A', qty: 5 }), item({ sku: 'B', qty: -2 })])], page: { has_more: true } };
const P_EMPTY = { outlets: [], page: { returned: 0, has_more: true } };
const P2 = { as_of: '2026-09-07T08:10:05+07:00', outlets: [outlet('234020', [item({ sku: 'C', qty: 0 })])], page: { has_more: false } };

describe('fetchStockFor — proxy + đệm 5 phút', () => {
    beforeEach(() => live.clearCache());
    it('nhiều trang (trang rỗng has_more vẫn tiếp), qty âm/0 giữ nguyên, as_of = response đầu, không ném', async () => {
        const mock = makeMockBtcom26({ stockPages: [P1, P_EMPTY, P2] });
        const r = await live.fetchStockFor(extDb(), mock.provider(), [11, 12], { now: () => 1000 });
        assert.equal(mock.calls.filter((c) => c.path.endsWith('/outlets/stock')).length, 3);
        assert.equal(mock.calls[0].query.include_zero, 'true');
        assert.equal(mock.calls[0].query.outlet_codes, '448710,234020');
        const by = Object.fromEntries(r.results.map((x) => [x.customer, x]));
        assert.equal(by[11].ok, true);
        assert.equal(by[11].as_of, '2026-09-07T08:10:00+07:00');
        assert.deepEqual(by[11].items.map((i) => [i.sku, i.qty]), [['A', 5], ['B', -2]]);
        assert.equal(by[11].has_shortage, true);
        assert.equal(by[11].cached, false);
        assert.deepEqual(by[12].items.map((i) => [i.sku, i.qty]), [['C', 0]]);
        assert.ok(r.server_time);
    });
    it('🔺 2 lần gọi trong 5 phút cùng mã → 1 request btcom26; hết TTL → gọi lại; force → gọi lại', async () => {
        const mock = makeMockBtcom26({ stockPages: [{ outlets: [outlet('448710', [item()])], page: { has_more: false } }] });
        const p = mock.provider();
        let now = 0;
        const stock = () => mock.calls.filter((c) => c.path.endsWith('/outlets/stock')).length;
        const a = await live.fetchStockFor(extDb(), p, [11], { now: () => now });
        assert.equal(a.results[0].cached, false);
        now += 4 * 60 * 1000;
        const b = await live.fetchStockFor(extDb(), p, [11], { now: () => now });
        assert.equal(b.results[0].cached, true);
        assert.equal(b.results[0].items.length, 1);
        assert.equal(stock(), 1);
        await live.fetchStockFor(extDb(), p, [11], { now: () => now, force: true });
        assert.equal(stock(), 2);
        now += 6 * 60 * 1000;
        await live.fetchStockFor(extDb(), p, [11], { now: () => now });
        assert.equal(stock(), 3);
    });
    it('KH không phải vnpost / thiếu mã / mã sai định dạng → no_external_code, không gọi btcom26', async () => {
        const mock = makeMockBtcom26({});
        const r = await live.fetchStockFor(extDb(), mock.provider(), [13, 14, 99]);
        assert.ok(r.results.every((x) => x.ok === false && x.reason === 'no_external_code'));
        assert.equal(mock.calls.length, 0);
    });
    it('điểm không có trong response (không có dòng tồn) → ok:true, items:[] và được đệm', async () => {
        const mock = makeMockBtcom26({ stockPages: [{ outlets: [], page: { has_more: false } }] });
        const p = mock.provider();
        const r = await live.fetchStockFor(extDb(), p, [11]);
        assert.deepEqual([r.results[0].ok, r.results[0].items], [true, []]);
        const r2 = await live.fetchStockFor(extDb(), p, [11]);
        assert.equal(r2.results[0].cached, true);
    });
    it('> 200 mã → chia lô (2 request), mỗi lô ≤200', async () => {
        const exts = Array.from({ length: 250 }, (_, i) => ({ customer: 1000 + i, external_code: String(100000 + i) }));
        const db = baseDb({ 'rt.customer.ext': { search: async () => exts } });
        const mock = makeMockBtcom26({ stockPages: [{ outlets: [], page: { has_more: false } }] });
        await live.fetchStockFor(db, mock.provider(), exts.map((e) => e.customer));
        const calls = mock.calls.filter((c) => c.path.endsWith('/outlets/stock'));
        assert.equal(calls.length, 2);
        assert.equal(calls[0].query.outlet_codes.split(',').length, 200);
        assert.equal(calls[1].query.outlet_codes.split(',').length, 50);
    });
    it('lỗi btcom26: 401 → upstream_auth (không ném, không đệm); 500 liên tục → upstream_unavailable + request_id; 429 liên tục → rate_limited', async () => {
        const a = await live.fetchStockFor(extDb(), makeMockBtcom26({}).provider({ apiKey: 'sai' }), [11]);
        assert.equal(a.results[0].ok, false);
        assert.equal(a.results[0].reason, 'upstream_auth');
        assert.equal(live._cache.size, 0);
        const b = await live.fetchStockFor(extDb(), makeMockBtcom26({ scenario: { fail: [1, 2, 3, 4].map((at) => ({ at, status: 500, request_id: 'req_x' })) } }).provider(), [11]);
        assert.equal(b.results[0].reason, 'upstream_unavailable');
        assert.equal(b.results[0].request_id, 'req_x');
        const c = await live.fetchStockFor(extDb(), makeMockBtcom26({ scenario: { fail: [1, 2, 3, 4].map((at) => ({ at, status: 429, reset: 1 })) } }).provider(), [11]);
        assert.equal(c.results[0].reason, 'rate_limited');
    });
    it('has_more mà thiếu next_cursor → upstream_unavailable (không lặp vô hạn)', async () => {
        const mock = makeMockBtcom26({ stockPages: [{ outlets: [], page: { returned: 0, has_more: true } }] });
        const p = mock.provider();
        const orig = p._http; p._http = async (u, c) => { const r = await orig(u, c); if (r.data && r.data.page) r.data.page.next_cursor = null; return r; };
        const r = await live.fetchStockFor(extDb(), p, [11]);
        assert.equal(r.results[0].reason, 'upstream_unavailable');
    });
});

describe('rt.mobile.vnpost_stock — phạm vi sale, ≤200, provider', () => {
    beforeEach(() => live.clearCache());
    function makeMobile(fx) {
        const provider = fx.provider === undefined ? makeMockBtcom26({ stockPages: [P1, P2] }).provider() : fx.provider;
        const db = baseDb({
            'rt.customer.ext': { search: async (d) => { const ids = dom(d, 'customer', 'IN'); return EXTS.filter((e) => ids.includes(e.customer)); } },
            'rt.route.assignment': { search: async () => [{ route: 10, from_date: null, to_date: null }] },
            'rt.route.line': { search: async () => [{ customer: 11, active: true }] },
            'rt.customer.saleman': { search: async () => [{ customer: 12 }] },
            'wh.customer': { search: async () => [] },
            'sys.service.provider': { get_provider: async () => provider },
        });
        const m = new RtMobile(db);
        m.context = { user: { id: 7 } };
        return m;
    }
    it('KH trong phạm vi (tuyến/gán) → có items; ngoài phạm vi → out_of_scope, không gọi', async () => {
        const m = makeMobile({});
        const r = await m.vnpost_stock({ customers: [11, 12, 99] });
        const by = Object.fromEntries(r.results.map((x) => [x.customer, x]));
        assert.equal(by[11].ok, true);
        assert.equal(by[11].items.length, 2);
        assert.equal(by[12].items.length, 1);
        assert.deepEqual([by[99].ok, by[99].reason], [false, 'out_of_scope']);
        assert.ok(r.server_time);
    });
    it('thiếu customers / >200 → lỗi rõ; chưa cấu hình provider → upstream_auth kèm message, không ném', async () => {
        const m = makeMobile({});
        await assert.rejects(() => m.vnpost_stock({}), /Thiếu danh sách/);
        await assert.rejects(() => m.vnpost_stock({ customers: Array.from({ length: 201 }, (_, i) => i + 1) }), /Tối đa 200/);
        const none = makeMobile({ provider: null });
        const r = await none.vnpost_stock({ customers: [11] });
        assert.deepEqual([r.results[0].ok, r.results[0].reason], [false, 'upstream_auth']);
        assert.match(r.results[0].message, /Chưa tạo provider/);
    });
    it('force → gọi lại btcom26 dù đã đệm', async () => {
        const mock = makeMockBtcom26({ stockPages: [P1, P2] });
        const m = makeMobile({ provider: mock.provider() });
        await m.vnpost_stock({ customers: [11] });
        await m.vnpost_stock({ customers: [11] });
        const n1 = mock.calls.filter((c) => c.path.endsWith('/outlets/stock')).length;
        await m.vnpost_stock({ customers: [11], force: true });
        assert.ok(mock.calls.filter((c) => c.path.endsWith('/outlets/stock')).length > n1);
    });
});

describe('rt.customer.ext.vnpost_stock_live — tab Tồn kho', () => {
    beforeEach(() => live.clearCache());
    it('trả kết quả 1 điểm (ok/items/as_of); thiếu provider → ok:false; KH btnet → no_external_code', async () => {
        const provider = makeMockBtcom26({ stockPages: [P1, P2] }).provider();
        const models = {
            'sys.service.provider': { get_provider: async () => provider },
            'rt.customer.ext': { search: async (d) => { const ids = dom(d, 'customer', 'IN'); return EXTS.filter((e) => ids.includes(e.customer)); } }, // helper đọc qua db.getModel
        };
        const m = new RtCustomerExt(baseDb(models));
        m.context = { user: { id: 1 } };
        const r = await m.vnpost_stock_live({ customer: 11 });
        assert.equal(r.ok, true);
        assert.equal(r.items.length, 2);
        assert.equal(r.as_of, '2026-09-07T08:10:00+07:00');
        const b = await m.vnpost_stock_live({ customer: 13 });
        assert.deepEqual([b.ok, b.reason], [false, 'no_external_code']);
        models['sys.service.provider'] = { get_provider: async () => null };
        const c = await m.vnpost_stock_live({ customer: 11, force: true });
        assert.deepEqual([c.ok, c.reason], [false, 'upstream_auth']);
        await assert.rejects(() => m.vnpost_stock_live({}), /Thiếu điểm bán/);
    });
});

/* ===================== Bug 504 · fetchStockFor/rt.mobile dùng profile interactive → lỗi tới NHANH ===================== */
describe('fetchStockFor — interactive: btcom26 hỏng vẫn trả cấu trúc trong ≤12s', () => {
    beforeEach(() => live.clearCache());
    it('gọi outletsStock với profile interactive; 500 liên tục → upstream_unavailable sau 1 lần thử lại (2s)', async () => {
        const mock = makeMockBtcom26({ scenario: { fail: [1, 2, 3, 4].map((at) => ({ at, status: 500, request_id: 'req_p' })) } });
        const sleeps = [];
        const p = mock.provider({ _sleep: async (ms) => { sleeps.push(ms); } });
        const r = await live.fetchStockFor(extDb(), p, [11]);
        assert.deepEqual([r.results[0].ok, r.results[0].reason, r.results[0].request_id], [false, 'upstream_unavailable', 'req_p']);
        assert.deepEqual(sleeps, [2000]);
        assert.equal(mock.calls.filter((c) => c.path.endsWith('/outlets/stock')).length, 2);
    });
    it('429 Reset dài → rate_limited kèm reset_sec ngay; vượt ngân sách → reason timeout', async () => {
        const long = makeMockBtcom26({ scenario: { fail: [{ at: 1, status: 429, reset: 45 }] } });
        const r = await live.fetchStockFor(extDb(), long.provider(), [11]);
        assert.deepEqual([r.results[0].reason, r.results[0].reset_sec], ['rate_limited', 45]);
        let now = 0;
        const slow = makeMockBtcom26({ scenario: { fail: [1, 2, 3].map((at) => ({ at, status: 500 })) } });
        const p = slow.provider({ _now: () => now, _sleep: async (ms) => { now += ms; } });
        const orig = p._http; p._http = async (u, c) => { now += 6000; return orig(u, c); };
        const t = await live.fetchStockFor(extDb(), p, [11], { now: () => now });
        assert.ok(['timeout', 'upstream_unavailable'].includes(t.results[0].reason));
    });
    it('rt.mobile.vnpost_stock với btcom26 hỏng → trả 200-shape {results:[{ok:false, reason}]} không ném', async () => {
        const mock = makeMockBtcom26({ scenario: { fail: [1, 2, 3, 4].map((at) => ({ at, status: 500, request_id: 'req_m' })) } });
        const provider = mock.provider();
        const db = baseDb({
            'rt.customer.ext': { search: async (d) => { const ids = dom(d, 'customer', 'IN'); return EXTS.filter((e) => ids.includes(e.customer)); } },
            'rt.route.assignment': { search: async () => [{ route: 10, from_date: null, to_date: null }] },
            'rt.route.line': { search: async () => [{ customer: 11, active: true }] },
            'rt.customer.saleman': { search: async () => [] }, 'wh.customer': { search: async () => [] },
            'sys.service.provider': { get_provider: async () => provider },
        });
        const m = new RtMobile(db); m.context = { user: { id: 7 } };
        const r = await m.vnpost_stock({ customers: [11] });
        assert.deepEqual([r.results[0].ok, r.results[0].reason, r.results[0].request_id], [false, 'upstream_unavailable', 'req_m']);
    });
});
