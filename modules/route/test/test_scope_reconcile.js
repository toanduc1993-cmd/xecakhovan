const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const sync = require('../lib/sync');
const { scopeOfSaleman } = require('../lib/route_membership');
const RtMobile = require('../models/rt.mobile');

/** 75A — đối soát phạm vi: scope trong bootstrap/delta + tombstone khi gỡ phân công hết nguồn. */
const logger = { info() {}, debug() {}, warn() {}, error() {} };
const dom = (d, field, op) => ((d || []).filter(Array.isArray).find((x) => x[0] === field && (!op || x[1] === op)) || [])[2];
const day = (off) => new Date(Date.now() + off * 86400 * 1000).toISOString().slice(0, 10);

function makeDb(fx) {
    fx.tombs = [];
    const models = {
        'res.setting': { search: async () => [], readStr: async () => null },
        'rt.route.assignment': { search: async (d) => (fx.assignments || []).filter((a) => dom(d, 'saleman', '=') == null || (a.saleman == null ? 7 : a.saleman) === dom(d, 'saleman', '=')) },
        'rt.route': { search: async (d) => { const ids = dom(d, 'id', 'IN'); const since = dom(d, 'updated_at', '>'); return (fx.routes || []).filter((r) => (!ids || ids.includes(r.id)) && (!since || r.updated_at > since)); } },
        user: { search: async () => [] },
        'rt.route.line': { search: async (d) => { const ids = dom(d, 'route', 'IN'); const since = dom(d, 'updated_at', '>'); return (fx.lines || []).filter((l) => (!ids || ids.includes(l.route)) && (dom(d, 'active', '=') !== true || l.active !== false) && (!since || (l.updated_at || '') > since)); } },
        'wh.customer': { search: async (d) => { const ids = dom(d, 'id', 'IN'); const cb = dom(d, 'created_by_saleman', '='); return (fx.customers || []).filter((c) => (!ids || ids.includes(c.id)) && (cb == null || c.created_by_saleman === cb)); } },
        'rt.customer.saleman': { search: async (d) => (fx.manual || []).filter((r) => r.saleman === dom(d, 'saleman', '=')) },
        product: { search: async () => [] }, 'product.units': { search: async () => [] }, 'rt.survey': { search: async () => [] },
        'rt.tombstone': { search: async () => [], write: async (a) => { fx.tombs.push(a); return a; } },
        'rt.offroute': { search: async () => [] }, 'rt.customer.draft': { search: async () => [] },
    };
    if (fx.broken) models[fx.broken] = { search: async () => { throw new Error('DB down ' + fx.broken); }, first: async () => { throw new Error('DB down'); } };
    return { pool: {}, app: { logger, getContext: () => ({}) }, getModel: (n) => { if (!models[n]) throw new Error('no model ' + n); const mm = models[n]; if (!mm.columns) mm.columns = []; if (!mm.tableName) mm.tableName = n.replace(/\./g, '_'); return mm; } };
}
function makeMobile(fx) { const m = new RtMobile(makeDb(fx)); m.context = { user: { id: 7 } }; return m; }

const ROUTES = [{ id: 12, code: 'T12', name: 'A', active: true, updated_at: '2026-05-01T00:00:00Z' }, { id: 13, code: 'T13', name: 'B', active: true, updated_at: '2026-05-01T00:00:00Z' }, { id: 14, code: 'T14', name: 'C', active: true, updated_at: '2026-05-01T00:00:00Z' }];
const LINES = [
    { id: 101, route: 12, customer: 115, weekdays: [2], active: true, updated_at: '2026-05-01T00:00:00Z' },
    { id: 102, route: 13, customer: 116, weekdays: [3], active: true, updated_at: '2026-05-01T00:00:00Z' },
    { id: 103, route: 14, customer: 117, weekdays: [4], active: true, updated_at: '2026-05-01T00:00:00Z' },
    { id: 104, route: 12, customer: 118, weekdays: [2], active: false, updated_at: '2026-05-01T00:00:00Z' },
];
const CUSTS = [{ id: 115 }, { id: 116 }, { id: 117 }, { id: 118 }, { id: 119, created_by_saleman: 7 }, { id: 120 }];
const FX = () => ({
    assignments: [
        { route: 12, from_date: null, to_date: null },            // hiệu lực
        { route: 13, from_date: null, to_date: day(-1) },         // HẾT HẠN hôm qua
        { route: 14, from_date: day(1), to_date: null },          // SẮP tới
    ],
    routes: ROUTES, lines: LINES, customers: CUSTS, manual: [{ saleman: 7, customer: 120 }],
});

describe('75A · lib/sync.withScope — additive, chỉ gắn khi hợp lệ', () => {
    it('bootstrap/delta không truyền scope → không có khoá; scope thiếu complete/mảng → không gắn', () => {
        const b = sync.buildBootstrap({ serverTime: 't', rules: {} });
        assert.ok(!('scope' in b));
        assert.ok(!('scope' in sync.buildDelta({ serverTime: 't', changed: {} })));
        assert.ok(!('scope' in sync.buildDelta({ serverTime: 't', changed: {}, scope: { complete: false, route_ids: [], customer_ids: [] } })));
        assert.ok(!('scope' in sync.buildDelta({ serverTime: 't', changed: {}, scope: null })));
        const ok = sync.buildDelta({ serverTime: 't', changed: {}, scope: { complete: true, as_of: 't', route_ids: [1], customer_ids: [2] } });
        assert.deepEqual(ok.scope, { complete: true, as_of: 't', route_ids: [1], customer_ids: [2] });
    });
});

describe('75A · scopeOfSaleman = tuyến hiệu lực + unionCustomerIdsOfSaleman', () => {
    it('hết hạn hôm qua / sắp tới → KHÔNG trong scope; dòng inactive bỏ; gán tay + tự tạo có', async () => {
        const s = await scopeOfSaleman(makeDb(FX()), 7);
        assert.deepEqual(s.route_ids, [12]);
        assert.deepEqual([...s.customer_ids].sort(), [115, 119, 120]);
    });
});

describe('75A · rt.mobile.sync_bootstrap / sync_delta mang scope', () => {
    it('bootstrap: scope.route_ids chỉ tuyến hiệu lực, customer_ids = hợp 3 nguồn, complete:true, as_of = server_time', async () => {
        const r = await makeMobile(FX()).sync_bootstrap({});
        assert.equal(r.scope.complete, true);
        assert.equal(r.scope.as_of, r.server_time);
        assert.deepEqual(r.scope.route_ids, [12]);
        assert.deepEqual([...r.scope.customer_ids].sort(), [115, 119, 120]);
    });
    it('bootstrap sale không có gì → vẫn có scope rỗng (App dọn hết)', async () => {
        const r = await makeMobile({ assignments: [], customers: [] }).sync_bootstrap({});
        assert.deepEqual(r.scope.route_ids, []);
        assert.deepEqual(r.scope.customer_ids, []);
        assert.deepEqual(r.customers, []);
    });
    it('delta: có scope; tính phạm vi LỖI (rt.customer.saleman hỏng) → KHÔNG có scope, phần khác vẫn trả', async () => {
        const ok = await makeMobile(FX()).sync_delta({ sync_token: '2026-06-01T00:00:00.000Z' });
        assert.deepEqual(ok.scope.route_ids, [12]);
        assert.deepEqual([...ok.scope.customer_ids].sort(), [115, 119, 120]);
        const fx = FX(); fx.broken = 'rt.customer.saleman';
        const bad = await makeMobile(fx).sync_delta({ sync_token: '2026-06-01T00:00:00.000Z' });
        assert.ok(!('scope' in bad));
        assert.ok(Array.isArray(bad.changed.customers) && bad.sync_token);
        const badB = await makeMobile(fx).sync_bootstrap({});
        assert.ok(!('scope' in badB));
        assert.ok(badB.customers.length >= 1); // C1 soft-fail: vẫn trả KH tuyến
    });
    it('delta: tuyến MỚI vào phạm vi từ token (phân công mới ghi / from_date vừa tới) → gửi lại route + toàn bộ dòng dù không đổi', async () => {
        const token = new Date(Date.now() - 86400 * 1000).toISOString(); // hôm qua cùng giờ
        const fx = FX();
        fx.assignments = [
            { route: 12, from_date: null, to_date: null, updated_at: '2026-05-01T00:00:00Z' },        // cũ → không gửi lại
            { route: 13, from_date: null, to_date: null, updated_at: new Date().toISOString() },       // phân công MỚI
            { route: 14, from_date: day(0), to_date: null, updated_at: '2026-05-01T00:00:00Z' },       // from_date = hôm nay
        ];
        const r = await makeMobile(fx).sync_delta({ sync_token: token });
        assert.deepEqual(r.changed.routes.map((x) => x.id).sort(), [13, 14]);
        assert.deepEqual(r.changed.route_lines.map((x) => x.id).sort(), [102, 103]);
        assert.deepEqual(r.scope.route_ids.sort(), [12, 13, 14]);
        // token đã là hôm nay (from_date không mới hơn NGÀY token) và phân công 13 ghi trước token → không gửi lại nữa
        const later = await makeMobile(fx).sync_delta({ sync_token: new Date(Date.now() + 1000).toISOString() });
        assert.deepEqual(later.changed.routes, []);
        assert.deepEqual(later.changed.route_lines, []);
    });
});
