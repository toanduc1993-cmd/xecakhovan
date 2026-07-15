const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const RtMobile = require('../models/rt.mobile');
const { shapeProduct } = require('../lib/sync');
const auth = require('../auth');

const logger = { info() {}, debug() {}, warn() {}, error() {} };
function makeMobile(fx) {
    const captured = { queries: [] };
    const models = {
        product: { search: async (domains) => { captured.productDomains = domains; return fx.allSalable || []; } },
        'product.units': { search: async () => fx.units || [] },
        'res.setting': { readInt: async (id, def) => (fx.settings && fx.settings[id] != null ? fx.settings[id] : def) },
        'wh.storer.user': { mine: async () => fx.storers || [] },
        'sale.price': { products: async (dom, opts) => { captured.priceOpts = opts; return fx.priceProducts || []; } },
        'sale.order': {
            check_availability: async (orderId, owner, ids) => {
                captured.avail = { orderId, owner, ids };
                if (fx.availError) throw new Error(fx.availError);
                return fx.availability || {};
            },
        },
    };
    const db = {
        pool: { query: async (q) => { captured.queries.push(q); return { rows: fx.instockRows || [] }; } },
        app: { logger },
        getModel: (n) => {
            if (!models[n]) throw new Error('no ' + n);
            const mm = models[n];
            if (!mm.columns) mm.columns = [];
            if (!mm.tableName) mm.tableName = n.replace(/\./g, '_');
            return mm;
        },
    };
    const m = new RtMobile(db);
    m.context = { user: { id: 7, party_id: 99 } };
    m._captured = captured;
    return m;
}

describe('rt.mobile · _salable_products — tồn khả dụng (available = instock − pending)', () => {
    it('có owner → available = instock − pending (tái dùng check_availability), kèm stock_at ISO', async () => {
        const m = makeMobile({
            storers: [{ id: 3 }],
            settings: {},
            allSalable: [
                { id: 1, code: 'P1', name: 'SP1', list_price: 100 },
                { id: 2, code: 'P2', name: 'SP2', list_price: 200 },
            ],
            availability: {
                1: { instock: 10, pending: 3 },
                2: { instock: 2, pending: 7 }, // hết hàng: pending vượt tồn
            },
        });
        const r = (await m._salable_products()).products;
        // Contract phần tử giữ nguyên (bao ngoài thêm {products, price_source, price_error})
        assert.equal(r[0].id, 1);
        assert.equal(r[0].list_price, 100);
        assert.deepEqual(r[0].units, []);
        // Field mới
        assert.equal(r[0].available, 7); // 10 − 3
        assert.equal(r[1].available, -5); // 2 − 7 → ≤ 0, GIỮ NGUYÊN không âm-hoá/clamp sai
        assert.ok(r[1].available <= 0);
        assert.ok(!Number.isNaN(Date.parse(r[0].stock_at)));
        assert.equal(r[0].stock_at, r[1].stock_at);
        // Tái dùng đúng check_availability theo owner của user
        assert.equal(m._captured.avail.owner, 3);
        assert.deepEqual(m._captured.avail.ids, [1, 2]);
    });
    it('không xác định owner → trả TỔNG tồn từ vw_product_instock (không trừ pending)', async () => {
        const m = makeMobile({
            storers: [],
            settings: {},
            allSalable: [
                { id: 1, code: 'P1', name: 'SP1', list_price: 100 },
                { id: 2, code: 'P2', name: 'SP2', list_price: 200 },
            ],
            instockRows: [{ id: 1, quantity: 4 }],
        });
        const r = (await m._salable_products()).products;
        assert.equal(r[0].available, 4);
        assert.equal(r[1].available, 0); // không có dòng tồn → 0
        assert.match(m._captured.queries[0].text, /vw_product_instock/);
        assert.deepEqual(m._captured.queries[0].values, [[1, 2]]);
        assert.equal(m._captured.avail, undefined); // KHÔNG gọi check_availability
    });
    it('tính tồn lỗi → soft-fail: catalog vẫn trả, available/stock_at = null', async () => {
        const m = makeMobile({
            storers: [{ id: 3 }],
            settings: {},
            allSalable: [{ id: 1, code: 'P1', name: 'SP1', list_price: 100 }],
            availError: 'db down',
        });
        const r = (await m._salable_products()).products;
        assert.equal(r.length, 1);
        assert.equal(r[0].list_price, 100);
        assert.equal(r[0].available, null);
        assert.equal(r[0].stock_at, null);
    });
});

describe('rt.mobile · products_stock — refresh tồn realtime', () => {
    it('đăng ký quyền MOBILE như các method App khác', () => {
        const m = makeMobile({});
        assert.equal(m.permissions().products_stock, auth.MOBILE);
    });
    it('truyền products → chỉ tính đúng các SP đó', async () => {
        const m = makeMobile({
            storers: [{ id: 3 }],
            settings: {},
            availability: { 2: { instock: 8, pending: 2 }, 5: { instock: 0, pending: 1 } },
        });
        const r = await m.products_stock({ products: [2, 5] });
        assert.deepEqual(r.items, [
            { product: 2, available: 6 },
            { product: 5, available: -1 },
        ]);
        assert.ok(!Number.isNaN(Date.parse(r.stock_at)));
        assert.deepEqual(m._captured.avail.ids, [2, 5]);
        assert.equal(m._captured.productDomains, undefined); // KHÔNG quét toàn bộ product
    });
    it('63A: không truyền products / rỗng → items [] — KHÔNG còn trả toàn bộ catalog 76k SP', async () => {
        const m = makeMobile({
            storers: [{ id: 3 }],
            settings: {},
            allSalable: [{ id: 1 }, { id: 2 }],
            availability: { 1: { instock: 5, pending: 0 } },
        });
        const r = await m.products_stock({});
        assert.deepEqual(r.items, []);
        assert.ok(!Number.isNaN(Date.parse(r.stock_at)));
        assert.equal(m._captured.productDomains, undefined); // KHÔNG quét bảng product
        assert.equal(m._captured.avail, undefined);          // KHÔNG query tồn
        const r2 = await m.products_stock({ products: [] });
        assert.deepEqual(r2.items, []);
    });
    it('63A: App gửi owner → tính tồn theo CHỦ HÀNG ĐANG CHỌN, không lấy storers[0]', async () => {
        const m = makeMobile({
            storers: [{ id: 3 }], // storers[0] = 3 — nhưng App đang chọn owner 5
            settings: {},
            availability: { 2: { instock: 8, pending: 2 } },
        });
        const r = await m.products_stock({ owner: 5, products: [2] });
        assert.equal(m._captured.avail.owner, 5); // theo owner App gửi
        assert.deepEqual(r.items, [{ product: 2, available: 6 }]);
    });
    it('63A: App CŨ không gửi owner → fallback storers[0], không vỡ', async () => {
        const m = makeMobile({
            storers: [{ id: 3 }],
            settings: {},
            availability: { 2: { instock: 4, pending: 1 } },
        });
        const r = await m.products_stock({ products: [2] });
        assert.equal(m._captured.avail.owner, 3); // fallback _sale_price_ctx → storers[0]
        assert.deepEqual(r.items, [{ product: 2, available: 3 }]);
    });
    it('owner null → fallback tổng vw_product_instock', async () => {
        const m = makeMobile({ storers: [], settings: {}, instockRows: [{ id: 9, quantity: 12 }] });
        const r = await m.products_stock({ products: [9] });
        assert.deepEqual(r.items, [{ product: 9, available: 12 }]);
        assert.match(m._captured.queries[0].text, /vw_product_instock/);
    });
});

describe('sync · shapeProduct — CHỈ THÊM field mới, giữ contract cũ', () => {
    it('truyền qua available + stock_at; field cũ nguyên vẹn', () => {
        const p = shapeProduct({ id: 1, code: 'P1', name: 'SP1', list_price: 100, units: [{ unit: 'thùng' }], available: 7, stock_at: '2026-07-13T00:00:00.000Z' });
        assert.deepEqual(p, { id: 1, code: 'P1', name: 'SP1', list_price: 100, units: [{ unit: 'thùng' }], available: 7, stock_at: '2026-07-13T00:00:00.000Z' });
    });
    it('thiếu tồn (nguồn cũ) → available/stock_at = null, không vỡ App cũ', () => {
        const p = shapeProduct({ id: 1, code: 'P1', name: 'SP1', list_price: 100 });
        assert.equal(p.available, null);
        assert.equal(p.stock_at, null);
        assert.deepEqual(p.units, []);
    });
});
