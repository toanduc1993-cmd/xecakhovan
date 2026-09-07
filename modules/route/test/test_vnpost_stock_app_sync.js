const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const RtVnpostStock = require('../models/rt.vnpost.stock');
const RtMobile = require('../models/rt.mobile');
const sync = require('../lib/sync');

/** C3 4B — sync vnpost_stock xuống App: bootstrap theo phạm vi, delta theo synced_at, tombstone sau full. */
const logger = { info() {}, debug() {}, warn() {}, error() {} };
const dom = (d, field, op) => ((d || []).filter(Array.isArray).find((x) => x[0] === field && (!op || x[1] === op)) || [])[2];
function baseDb(models = {}) {
    return {
        pool: {}, app: { logger, getContext: () => ({}) },
        getModel: (n) => { if (!models[n]) throw new Error('no model ' + n); const mm = models[n]; if (!mm.columns) mm.columns = []; if (!mm.tableName) mm.tableName = n.replace(/\./g, '_'); return mm; },
    };
}
const T1 = new Date('2026-09-07T01:00:00Z');
const STOCK = [
    { id: 1, external_code: '448710', sku: 'A', name: 'SP A', unit: 'Chai', unit_box: 'Thùng', items_per_box: 12, qty: '5.000', has_shortage: false, last_changed_at: T1, synced_at: T1, updated_at: T1 },
    { id: 2, external_code: '448710', sku: 'B', name: 'SP B', unit: 'Chai', qty: '-2.000', has_shortage: true, synced_at: T1, updated_at: T1 },
    { id: 3, external_code: '234020', sku: 'A', name: 'SP A', unit: 'Chai', qty: '1', has_shortage: false, synced_at: T1, updated_at: T1 },
];

describe('C3 4B · rt.vnpost.stock.for_customers — map external_code → customer, lọc phạm vi + since', () => {
    function make(fx) {
        const m = new RtVnpostStock(baseDb({ 'rt.customer.ext': { search: async (d) => { fx._extDom = d; const ids = dom(d, 'customer', 'IN'); return (fx.exts || []).filter((e) => ids.includes(e.customer)); } } }));
        m.search = async (d) => { fx._dom = d; const codes = dom(d, 'external_code', 'IN'); const since = dom(d, 'updated_at', '>'); return STOCK.filter((r) => codes.includes(r.external_code) && (!since || r.updated_at > new Date(since))); };
        return m;
    }
    it('chỉ KH vnpost có external_code trong danh sách; mỗi dòng kèm customer; KH btnet/ngoài phạm vi bị bỏ', async () => {
        const fx = { exts: [{ customer: 11, external_code: '448710' }, { customer: 12, external_code: '234020' }] };
        const rows = await make(fx).for_customers([11, 99]);
        assert.deepEqual(rows.map((r) => [r.customer, r.sku]), [[11, 'A'], [11, 'B']]);
        assert.deepEqual(dom(fx._extDom, 'pos_type', '='), 'vnpost');
    });
    it('since → domain updated_at > since (KHÔNG phải synced_at — mốc lượt cố định làm mất trang ghi sau); rỗng ids → []', async () => {
        const fx = { exts: [{ customer: 11, external_code: '448710' }] };
        const m = make(fx);
        await m.for_customers([11], '2026-09-07T02:00:00Z');
        assert.equal(dom(fx._dom, 'updated_at', '>'), '2026-09-07T02:00:00Z');
        assert.equal(dom(fx._dom, 'synced_at', '>'), undefined);
        assert.deepEqual(await m.for_customers([]), []);
    });
    it('1 external_code gắn 2 KH → nhân dòng theo KH', async () => {
        const fx = { exts: [{ customer: 11, external_code: '448710' }, { customer: 13, external_code: '448710' }] };
        const rows = await make(fx).for_customers([11, 13]);
        assert.equal(rows.length, 4);
    });
});

describe('C3 4B · lib/sync shape + bootstrap/delta/deleted', () => {
    it('shapeVnpostStock: qty số (âm), ISO time, id giữ để khớp tombstone', () => {
        const s = sync.shapeVnpostStock(Object.assign({ customer: 11 }, STOCK[1]));
        assert.equal(s.qty, -2);
        assert.equal(s.has_shortage, true);
        assert.equal(s.customer, 11);
        assert.equal(s.id, 2);
        assert.equal(s.synced_at, '2026-09-07T01:00:00.000Z');
        assert.equal(s.last_changed_at, null);
    });
    it('buildBootstrap có khoá vnpost_stock (rỗng khi không truyền); sync_token tính cả synced rows', () => {
        const out = sync.buildBootstrap({ serverTime: '2026-09-01T00:00:00.000Z', rules: {}, routes: [], route_lines: [], customers: [], products: [], surveys: [] });
        assert.deepEqual(out.vnpost_stock, []);
        const out2 = sync.buildBootstrap({ serverTime: '2026-09-01T00:00:00.000Z', rules: {}, routes: [], route_lines: [], customers: [], products: [], surveys: [], vnpost_stock: [Object.assign({ customer: 11 }, STOCK[0])] });
        assert.equal(out2.vnpost_stock.length, 1);
        assert.equal(out2.sync_token, '2026-09-07T01:00:00.000Z');
    });
    it('buildDelta: changed.vnpost_stock + deleted.vnpost_stock từ tombstone model rt.vnpost.stock', () => {
        const out = sync.buildDelta({ serverTime: '2026-09-08T00:00:00.000Z', sinceToken: null, changed: { vnpost_stock: [Object.assign({ customer: 11 }, STOCK[0])] }, tombstones: [{ model: 'rt.vnpost.stock', ref_id: 9 }, { model: 'rt.route.line', ref_id: 55 }] });
        assert.equal(out.changed.vnpost_stock[0].sku, 'A');
        assert.deepEqual(out.deleted.vnpost_stock, [9]);
        assert.deepEqual(out.deleted.route_lines, [55]);
    });
});

describe('C3 4B · rt.mobile sync_bootstrap / sync_delta mang vnpost_stock theo phạm vi sale', () => {
    function makeMobile(fx) {
        const db = baseDb({
            'res.setting': { search: async () => [], readStr: async () => null },
            'rt.route.assignment': { search: async () => fx.assigns || [] },
            'rt.route': { search: async () => fx.routes || [] },
            'rt.route.line': { search: async () => fx.lines || [] },
            'wh.customer': { search: async (d) => { const ids = dom(d, 'id', 'IN'); const since = dom(d, 'updated_at', '>'); if (ids) return (fx.customers || []).filter((c) => ids.includes(c.id) && (!since || (c.updated_at && c.updated_at > new Date(since)))); if (dom(d, 'created_by_saleman', '=') != null) return since ? [] : (fx.created || []); return []; } },
            'rt.customer.saleman': { search: async (d) => (dom(d, 'updated_at', '>') ? (fx.directChanged || []) : (fx.direct || [])) },
            product: { search: async () => [] }, 'product.units': { search: async () => [] }, 'rt.survey': { search: async () => [] },
            'rt.tombstone': { search: async (d) => { fx._tombDom = d; const keys = dom(d, 'ref_key', 'IN'); return (fx.tombstones || []).filter((t) => t.model === dom(d, 'model', '=') && (!keys || keys.includes(t.ref_key))); } },
            'rt.customer.ext': { search: async (d) => (fx.exts || []).filter((e) => dom(d, 'customer', 'IN').includes(e.customer)) },
            'rt.offroute': { search: async () => [] }, 'rt.customer.draft': { search: async () => [] },
            'rt.visit': { STATUS: { IN_PROGRESS: 1 }, search: async () => [] },
            'rt.vnpost.stock': { for_customers: async (ids, since) => { (fx._forCustomers = fx._forCustomers || []).push({ ids, since }); return (fx.stock || []).filter((r) => ids.includes(r.customer) && (!since || r.updated_at > new Date(since))); } },
        });
        const m = new RtMobile(db);
        m.context = { user: { id: 7 } };
        return m;
    }
    const CUST = [{ id: 11, code: 'V1', name: 'BĐ xã A' }, { id: 12, code: 'K1', name: 'Tạp hoá' }];
    it('bootstrap: vnpost_stock = dòng của KH trong phạm vi (tuyến ∪ gán ∪ tự tạo); App cũ: khoá mới additive', async () => {
        const m = makeMobile({ assigns: [{ route: 10 }], routes: [{ id: 10 }], lines: [{ id: 1, route: 10, customer: 11, active: true }], customers: CUST, direct: [{ customer: 12 }], stock: [Object.assign({ customer: 11 }, STOCK[0]), Object.assign({ customer: 99 }, STOCK[2])] });
        const fx = m.db.getModel('rt.vnpost.stock');
        const r = await m.sync_bootstrap({});
        assert.deepEqual(r.vnpost_stock.map((x) => [x.customer, x.sku, x.qty]), [[11, 'A', 5]]);
        assert.ok('routes' in r && 'customers' in r);
        void fx;
    });
    it('bootstrap không có KH nào → không gọi for_customers, vnpost_stock=[]', async () => {
        const fx = { assigns: [] };
        const m = makeMobile(fx);
        const r = await m.sync_bootstrap({});
        assert.deepEqual(r.vnpost_stock, []);
        assert.equal(fx._forCustomers, undefined);
    });
    it('delta: KH mới vào phạm vi (trong changed.customers) nhận TOÀN BỘ tồn; KH còn lại chỉ dòng updated_at > token; tombstone lọc ref_key theo mã điểm trong phạm vi', async () => {
        const fx = {
            assigns: [{ route: 10 }], lines: [{ id: 1, route: 10, customer: 11, active: true, updated_at: new Date('2026-09-08T00:00:00Z') }], customers: CUST, direct: [{ customer: 12 }],
            exts: [{ customer: 11, external_code: '448710' }, { customer: 12, external_code: '234020' }],
            stock: [Object.assign({ customer: 11 }, STOCK[0]), Object.assign({ customer: 12 }, STOCK[2], { updated_at: new Date('2026-09-08T01:00:00Z') })],
            tombstones: [{ model: 'rt.vnpost.stock', ref_id: 3, ref_key: '448710', at: new Date('2026-09-08T01:00:00Z') }, { model: 'rt.vnpost.stock', ref_id: 4, ref_key: '999999', at: new Date('2026-09-08T01:00:00Z') }],
        };
        const m = makeMobile(fx);
        const r = await m.sync_delta({ sync_token: '2026-09-07T12:00:00.000Z' });
        // KH 11 vừa đổi dòng tuyến (updated_at > token) → trong changed.customers → tồn cũ (updated_at T1 < token) vẫn xuống
        const full = fx._forCustomers.find((c) => c.since == null);
        const delta = fx._forCustomers.find((c) => c.since != null);
        assert.deepEqual(full.ids, [11]);
        assert.deepEqual(delta.ids, [12]);
        assert.deepEqual(r.changed.vnpost_stock.map((x) => x.customer).sort(), [11, 12]);
        assert.deepEqual(r.deleted.vnpost_stock, [3]); // 999999 ngoài phạm vi → không đẩy
        assert.deepEqual(dom(fx._tombDom, 'ref_key', 'IN').sort(), ['234020', '448710']);
    });
    it('thiếu model rt.vnpost.stock (module tắt/test cũ) → soft-fail, bootstrap vẫn trả vnpost_stock=[]', async () => {
        const m = makeMobile({ assigns: [{ route: 10 }], routes: [{ id: 10 }], lines: [{ id: 1, route: 10, customer: 11, active: true }], customers: CUST });
        const orig = m.db.getModel; m.db.getModel = (n) => { if (n === 'rt.vnpost.stock') throw new Error('no'); return orig(n); };
        const r = await m.sync_bootstrap({});
        assert.deepEqual(r.vnpost_stock, []);
    });
});
