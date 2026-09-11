const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const RtMobile = require('../models/rt.mobile');

const logger = { info() {}, debug() {}, warn() {}, error() {} };
function makeMobile(fx) {
    const captured = {};
    const models = {
        product: { search: async () => fx.allSalable || [] },
        'product.units': { search: async () => fx.units || [] },
        'res.setting': { readInt: async (id, def) => (fx.settings && fx.settings[id] != null ? fx.settings[id] : def) },
        'wh.storer.user': { mine: async () => fx.storers || [] },
        'sale.price': {
            products: async (dom, opts) => { captured.opts = opts; return fx.priceProducts || []; },
        },
    };
    const db = {
        pool: {}, app: { logger },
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

describe('rt.mobile · _salable_products ĐỒNG NHẤT luồng đặt đơn (sale.price.products)', () => {
    it('chưa cấu hình bảng giá → fallback toàn bộ salable + list_price', async () => {
        const m = makeMobile({ settings: {}, allSalable: [{ id: 1, code: 'P1', name: 'SP1', list_price: 100 }] });
        const { products: r, price_source, price_error } = await m._salable_products();
        assert.equal(r.length, 1);
        assert.equal(r[0].list_price, 100);
        assert.equal(price_source, 'fallback'); // chưa cấu hình — fallback bình thường
        assert.equal(price_error, null);       // KHÔNG phải lỗi
        assert.equal(m._captured.opts, undefined); // KHÔNG gọi sale.price.products
    });
    it('có bảng giá → DÙNG sale.price.products; list_price = giá bảng giá (cột price), fallback list_price', async () => {
        const m = makeMobile({
            settings: { 'bt.saleman.sale_price': 5 },
            priceProducts: [
                { id: 1, code: 'P1', name: 'SP1', list_price: 100, price: 90 }, // có giá bảng giá
                { id: 2, code: 'P2', name: 'SP2', list_price: 200, price: null }, // thiếu → fallback
            ],
        });
        const { products: r, price_source } = await m._salable_products();
        assert.equal(price_source, 'sale_price');
        assert.equal(m._captured.opts.sale_price, 5); // gọi đúng bảng giá
        assert.equal(r.find((p) => p.id === 1).list_price, 90);
        assert.equal(r.find((p) => p.id === 2).list_price, 200);
    });
    it('chủ hàng (storer) override bảng giá + truyền owner', async () => {
        const m = makeMobile({
            storers: [{ id: 3 }],
            settings: { 'bt.saleman.sale_price': 5, 'bt.saleman.sale_price.3': 8 },
            priceProducts: [{ id: 1, code: 'P1', name: 'SP1', list_price: 100, price: 70 }],
        });
        const { products: r } = await m._salable_products();
        assert.equal(m._captured.opts.sale_price, 8); // bảng giá của storer
        assert.equal(m._captured.opts.owner, 3);      // truyền owner cho sale.price.products
        assert.equal(r[0].list_price, 70);
    });
    it('sale.price.products lỗi → fallback toàn bộ salable', async () => {
        const m = makeMobile({ settings: { 'bt.saleman.sale_price': 5 }, allSalable: [{ id: 1, code: 'P1', name: 'SP1', list_price: 100 }] });
        m.db.getModel('sale.price').products = async () => { throw new Error('db down'); };
        const { products: r, price_source, price_error } = await m._salable_products();
        assert.equal(r[0].list_price, 100); // fallback an toàn
        assert.equal(price_source, 'fallback');
        assert.match(price_error, /db down/); // BE-2: lỗi được PHƠI RA, không nuốt im lặng
    });
});

/* ===================== A3 (đợt 2) · giá SP lẻ trong combo xuống App ===================== */
describe('rt.mobile · _salable_products kèm thành phần combo + GIÁ KHAI THEO COMBO (A3)', () => {
    function makeMobileCombo(fx) {
        const m = makeMobile(fx);
        const orig = m.db.getModel;
        const extra = {
            'product.combo': {
                search: async (dom) => {
                    const ids = ((dom || []).find((d) => d[0] === 'product' && d[1] === 'IN') || [])[2];
                    return (fx.comboRows || []).filter((r) => !ids || ids.includes(r.product));
                },
            },
        };
        m.db.getModel = (n) => {
            if (extra[n]) { const mm = extra[n]; mm.columns = []; mm.tableName = 'x'; return mm; }
            return orig(n);
        };
        // product.search: mock gốc trả allSalable cho mọi domain → tách theo domain id IN (tên SP lẻ).
        const prodModel = orig('product');
        prodModel.search = async (dom) => {
            const ids = ((dom || []).find((d) => d[0] === 'id' && d[1] === 'IN') || [])[2];
            if (ids) return (fx.allProducts || []).filter((p) => ids.includes(p.id));
            return fx.allSalable || [];
        };
        return m;
    }

    it('combo → items[] có price = product_combo.price (KHÔNG phải list_price SP lẻ), kèm unit/qty_unit/quantity', async () => {
        const m = makeMobileCombo({
            settings: {},
            allSalable: [
                { id: 10, code: 'CB1', name: 'Combo 1', list_price: 250 },
                { id: 1, code: 'P1', name: 'SP1', list_price: 100 }, // giá lẻ 100
            ],
            allProducts: [{ id: 1, code: 'P1', name: 'SP1' }, { id: 2, code: 'P2', name: 'SP2 (không salable)' }],
            comboRows: [
                { product: 10, item: 1, quantity: '2.00', qty_unit: '2.00', unit: 5, price: '90.00' },
                { product: 10, item: 2, quantity: '12.00', qty_unit: '1.00', unit: 6, price: '70.00' },
            ],
        });
        const { products } = await m._salable_products();
        const combo = products.find((p) => p.id === 10);
        assert.equal(combo.is_combo, true);
        assert.equal(combo.items.length, 2);
        const i1 = combo.items.find((i) => i.item === 1);
        assert.equal(i1.price, 90);      // giá KHAI THEO COMBO — không phải 100 (giá lẻ)
        assert.equal(i1.quantity, 2);
        assert.equal(i1.qty_unit, 2);
        assert.equal(i1.unit, 5);
        assert.equal(i1.code, 'P1');
        const i2 = combo.items.find((i) => i.item === 2);
        assert.equal(i2.price, 70);
        assert.equal(i2.name, 'SP2 (không salable)'); // thành phần không cần salable vẫn có tên
        // SP thường không bị ảnh hưởng
        const p1 = products.find((p) => p.id === 1);
        assert.equal(p1.is_combo, false);
        assert.deepEqual(p1.items, []);
        assert.equal(p1.list_price, 100);
    });
    it('thành phần chưa khai giá → price null (App hiện "—"), không ném lỗi', async () => {
        const m = makeMobileCombo({
            settings: {},
            allSalable: [{ id: 10, code: 'CB1', name: 'Combo 1', list_price: 250 }],
            allProducts: [{ id: 1, code: 'P1', name: 'SP1' }],
            comboRows: [{ product: 10, item: 1, quantity: '1', qty_unit: null, unit: null, price: null }],
        });
        const { products } = await m._salable_products();
        assert.equal(products[0].items[0].price, null);
        assert.equal(products[0].items[0].qty_unit, null);
    });
    it('thiếu model product.combo (soft-fail) → mọi SP is_combo=false, items=[], catalog không vỡ', async () => {
        const m = makeMobile({ settings: {}, allSalable: [{ id: 1, code: 'P1', name: 'SP1', list_price: 100 }] });
        const { products } = await m._salable_products();
        assert.equal(products[0].is_combo, false);
        assert.deepEqual(products[0].items, []);
    });
});
