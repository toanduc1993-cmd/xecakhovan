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
            { product: 2, available: 6, is_combo: false },
            { product: 5, available: -1, is_combo: false },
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
        assert.deepEqual(r.items, [{ product: 2, available: 6, is_combo: false }]);
    });
    it('63A: App CŨ không gửi owner → fallback storers[0], không vỡ', async () => {
        const m = makeMobile({
            storers: [{ id: 3 }],
            settings: {},
            availability: { 2: { instock: 4, pending: 1 } },
        });
        const r = await m.products_stock({ products: [2] });
        assert.equal(m._captured.avail.owner, 3); // fallback _sale_price_ctx → storers[0]
        assert.deepEqual(r.items, [{ product: 2, available: 3, is_combo: false }]);
    });
    it('owner null → fallback tổng vw_product_instock', async () => {
        const m = makeMobile({ storers: [], settings: {}, instockRows: [{ id: 9, quantity: 12 }] });
        const r = await m.products_stock({ products: [9] });
        assert.deepEqual(r.items, [{ product: 9, available: 12, is_combo: false }]);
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

/* 63A VĐ-3 — products_stock: combo tính tồn từ SP lẻ, ghép cùng SP thường. */
describe('rt.mobile · products_stock — combo (63A)', () => {
    function makeMobileCombo(fx) {
        const m = makeMobile(fx);
        const captured = m._captured;
        captured.availCalls = [];
        const models = {
            'product.combo': { search: async () => fx.comboRows || [] },
            'sale.order': {
                check_availability: async (orderId, owner, ids) => {
                    captured.availCalls.push({ owner, ids: [...ids].sort((a, b) => a - b) });
                    return fx.availability || {};
                },
            },
            'wh.storer.user': { mine: async () => fx.storers || [] },
            'res.setting': { readInt: async () => 0 },
        };
        const origGetModel = m.db.getModel;
        m.db.getModel = (n) => (models[n] ? models[n] : origGetModel(n));
        return m;
    }
    it('🔺 ghép combo + SP thường: combo 50=2×A+3×B (A=100, B=60) → 20, is_combo=true; SP thường giữ nguyên', async () => {
        const m = makeMobileCombo({
            comboRows: [
                { product: 50, item: 101, quantity: 2 },
                { product: 50, item: 102, quantity: 3 },
            ],
            availability: {
                101: { instock: 100, pending: 0 },
                102: { instock: 60, pending: 0 },
                7: { instock: 5, pending: 1 },
            },
        });
        const r = await m.products_stock({ owner: 73, products: [50, 7] });
        assert.deepEqual(r.items, [
            { product: 50, available: 20, is_combo: true },
            { product: 7, available: 4, is_combo: false },
        ]);
        // Tồn SP thường và tồn item combo: mỗi loại 1 lần query — combo KHÔNG N+1
        assert.equal(m._captured.availCalls.length, 2);
        assert.deepEqual(m._captured.availCalls[0].ids, [7]);          // SP thường
        assert.deepEqual(m._captured.availCalls[1].ids, [101, 102]);   // item mọi combo, 1 lần
        assert.equal(m._captured.availCalls[1].owner, 73);
    });
    it('combo có thành phần hết → available 0 (App hiện "Tồn: 0" thay vì combo luôn hết vì đơn vị ảo)', async () => {
        const m = makeMobileCombo({
            comboRows: [
                { product: 50, item: 101, quantity: 2 },
                { product: 50, item: 102, quantity: 1 },
            ],
            availability: { 101: { instock: 100, pending: 0 }, 102: { instock: 2, pending: 2 } },
        });
        const r = await m.products_stock({ owner: 73, products: [50] });
        assert.deepEqual(r.items, [{ product: 50, available: 0, is_combo: true }]);
    });
    it('tra product_combo lỗi (thiếu model) → soft-fail: coi như SP thường, không vỡ endpoint', async () => {
        const m = makeMobileCombo({
            comboRows: [],
            availability: { 7: { instock: 5, pending: 0 } },
        });
        m.db.getModel = ((orig) => (n) => {
            if (n === 'product.combo') throw new Error('no model');
            return orig(n);
        })(m.db.getModel);
        const r = await m.products_stock({ owner: 73, products: [7] });
        assert.deepEqual(r.items, [{ product: 7, available: 5, is_combo: false }]);
    });
});

/* 63A BE-7 Mức 2 — products_stock nhận cart: tồn combo trừ SP lẻ giỏ đã chiếm. */
describe('rt.mobile · products_stock — cart trừ giỏ (63A BE-7 Mức 2)', () => {
    function makeMobileCart(fx) {
        const m = makeMobile(fx);
        const captured = m._captured;
        captured.availCalls = [];
        const models = {
            'product.combo': {
                // domain-aware: products_stock lọc theo ids hiển thị, explodeToBaseItems theo giỏ
                search: async (domains) => {
                    const inCl = (domains || []).find((d) => d[0] === 'product');
                    const rows = fx.comboRows || [];
                    return inCl ? rows.filter((r) => inCl[2].includes(r.product)) : rows;
                },
            },
            'sale.order': {
                check_availability: async (orderId, owner, ids) => {
                    captured.availCalls.push({ owner, ids: [...ids].sort((a, b) => a - b) });
                    return fx.availability || {};
                },
            },
            'wh.storer.user': { mine: async () => fx.storers || [] },
            'res.setting': { readInt: async () => 0 },
        };
        const origGetModel = m.db.getModel;
        m.db.getModel = (n) => (models[n] ? models[n] : origGetModel(n));
        return m;
    }
    const COMBOS = [
        { product: 50, item: 101, quantity: 2 }, // combo A = 2 dầu
        { product: 51, item: 101, quantity: 4 }, // combo B = 4 dầu
    ];
    it('🔺 dầu tồn 100, giỏ 50×combo A → combo B hiện 0 (KHÔNG còn 25)', async () => {
        const m = makeMobileCart({
            comboRows: COMBOS,
            availability: { 101: { instock: 100, pending: 0 } },
        });
        const r = await m.products_stock({
            owner: 73,
            products: [51],
            cart: [{ product: 50, quantity: 50 }],
        });
        assert.deepEqual(r.items, [{ product: 51, available: 0, is_combo: true }]);
    });
    it('giỏ chiếm một phần → combo tính trên phần còn lại (dầu 100, giỏ 20×A=40 → B = floor(60/4)=15)', async () => {
        const m = makeMobileCart({
            comboRows: COMBOS,
            availability: { 101: { instock: 100, pending: 0 } },
        });
        const r = await m.products_stock({ owner: 73, products: [51], cart: [{ product: 50, quantity: 20 }] });
        assert.deepEqual(r.items, [{ product: 51, available: 15, is_combo: true }]);
    });
    it('cart rỗng/thiếu → hành vi như cũ (B = 25); SP thường KHÔNG trừ giỏ (App tự trừ)', async () => {
        const m = makeMobileCart({
            comboRows: COMBOS,
            availability: {
                101: { instock: 100, pending: 0 },
                7: { instock: 9, pending: 0 },
            },
        });
        const r = await m.products_stock({ owner: 73, products: [51, 7], cart: [{ product: 7, quantity: 3 }] });
        assert.deepEqual(r.items, [
            { product: 51, available: 25, is_combo: true }, // giỏ không đụng dầu
            { product: 7, available: 9, is_combo: false },  // SP thường giữ tồn kho, App tự trừ giỏ
        ]);
        const r2 = await m.products_stock({ owner: 73, products: [51] });
        assert.deepEqual(r2.items, [{ product: 51, available: 25, is_combo: true }]);
    });
});
