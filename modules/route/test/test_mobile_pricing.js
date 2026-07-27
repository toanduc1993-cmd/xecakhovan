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
