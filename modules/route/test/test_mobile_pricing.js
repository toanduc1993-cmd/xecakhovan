const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const RtMobile = require('../models/rt.mobile');

const logger = { info() {}, debug() {}, warn() {}, error() {} };
function makeMobile(fx) {
    const models = {
        product: { search: async () => fx.products || [] },
        'product.units': { search: async () => fx.units || [] },
        'res.setting': { readInt: async (id, def) => (fx.settings && fx.settings[id] != null ? fx.settings[id] : def) },
        'wh.storer.user': { mine: async () => fx.storers || [] },
        'sale.price.item': {
            search: async (dom) => {
                const sp = ((dom || []).find((d) => d[0] === 'sale_price') || [])[2];
                return (fx.items || []).filter((it) => it.sale_price === sp);
            },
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
    return m;
}

describe('rt.mobile · _salable_products lấy giá theo BẢNG GIÁ (đồng nhất luồng đặt đơn)', () => {
    const products = [
        { id: 1, code: 'P1', name: 'SP1', list_price: 100 },
        { id: 2, code: 'P2', name: 'SP2', list_price: 200 },
    ];
    it('chưa cấu hình bảng giá (setting=0) → dùng list_price', async () => {
        const m = makeMobile({ products, settings: {} });
        const r = await m._salable_products();
        assert.equal(r.find((p) => p.id === 1).list_price, 100);
        assert.equal(r.find((p) => p.id === 2).list_price, 200);
    });
    it('có bảng giá mặc định → giá theo item; SP thiếu item → fallback list_price', async () => {
        const m = makeMobile({ products, settings: { 'bt.saleman.sale_price': 5 }, items: [{ sale_price: 5, product: 1, price: 90 }] });
        const r = await m._salable_products();
        assert.equal(r.find((p) => p.id === 1).list_price, 90);  // giá bảng giá
        assert.equal(r.find((p) => p.id === 2).list_price, 200); // fallback
    });
    it('chủ hàng (storer) override bảng giá mặc định', async () => {
        const m = makeMobile({
            products, storers: [{ id: 3 }],
            settings: { 'bt.saleman.sale_price': 5, 'bt.saleman.sale_price.3': 8 },
            items: [{ sale_price: 8, product: 1, price: 70 }, { sale_price: 5, product: 1, price: 90 }],
        });
        const r = await m._salable_products();
        assert.equal(r.find((p) => p.id === 1).list_price, 70); // bảng giá storer (8), không phải mặc định (5)
    });
    it('lỗi nguồn bảng giá → soft-fail về list_price', async () => {
        const m = makeMobile({ products, settings: { 'bt.saleman.sale_price': 5 } });
        m.db.getModel('sale.price.item').search = async () => { throw new Error('db down'); };
        const r = await m._salable_products();
        assert.equal(r.find((p) => p.id === 1).list_price, 100); // fallback an toàn
    });
});
