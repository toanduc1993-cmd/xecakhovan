const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const RtMobile = require('../models/rt.mobile');

function makeMobile(fx) {
    const captured = { ctxByModel: {}, priceOpts: null, errorLogs: [], warnLogs: [] };
    const logger = {
        info() {}, debug() {},
        warn(o, msg) { captured.warnLogs.push({ o, msg }); },
        error(o, msg) { captured.errorLogs.push({ o, msg }); },
    };
    const models = {
        product: { search: async () => fx.allSalable || [{ id: 1, code: 'BIA', name: 'Bia', list_price: 0 }] },
        'product.units': { search: async () => [] },
        'res.setting': { readInt: async (id, def) => (fx.settings && fx.settings[id] != null ? fx.settings[id] : def) },
        'wh.storer.user': { mine: async () => fx.storers || [] },
        'sale.price': {
            products: async (dom, opts) => {
                captured.priceOpts = opts;
                // Mô phỏng bức tường quyền: CÓ user context → search override của sale.price
                // scope theo party/ALL_STORER (bộ khoá của web) → CVKD rớt (regression 455157e8).
                if (captured.ctxByModel['sale.price'] !== undefined) throw new Error('Access denied!');
                if (fx.priceError) throw new Error(fx.priceError);
                return fx.priceProducts || [];
            },
        },
        'sale.order': { check_availability: async () => fx.availability || {} },
    };
    const db = {
        pool: { query: async () => ({ rows: [] }) },
        app: { logger },
        getModel: (n, ctx) => {
            if (ctx !== undefined) captured.ctxByModel[n] = ctx;
            if (!models[n]) throw new Error('no ' + n);
            const mm = models[n];
            if (!mm.columns) mm.columns = [];
            if (!mm.tableName) mm.tableName = n.replace(/\./g, '_');
            return mm;
        },
    };
    const m = new RtMobile(db);
    // CVKD: CHỈ có rt_mobile — không VIEW_ORDER, không ALL_STORER.
    m.context = { user: { id: 37, username: 'linhht', party_id: 99, permissions: { get: () => false } } };
    m._captured = captured;
    return m;
}

describe('Bảng giá cho CVKD · regression 455157e8 (Access denied → 0đ)', () => {
    const fx = {
        settings: { 'bt.saleman.sale_price': 5 },
        storers: [{ id: 3 }],
        priceProducts: [{ id: 7, code: 'COMBO1', name: 'Combo Bia+Coca', price: 2785000, list_price: 0 }],
    };

    it('🔺 user CHỈ có rt_mobile → vẫn lấy được bảng giá + GIÁ THẬT (không rơi fallback 0đ)', async () => {
        const m = makeMobile(fx);
        const r = await m._salable_products();
        assert.equal(r.length, 1);
        assert.equal(r[0].code, 'COMBO1');
        assert.equal(r[0].list_price, 2785000, 'giá phải là giá bảng giá, không phải 0đ');
    });
    it('sale.price được lấy KHÔNG kèm user context (guard đã ở cửa vào MOBILE)', async () => {
        const m = makeMobile(fx);
        await m._salable_products();
        assert.ok(!('sale.price' in m._captured.ctxByModel), 'không được truyền user context vào sale.price');
    });
    it('phạm vi VẪN bị giới hạn: owner + sale_price truyền vào products() (sale không lấy được bảng giá chủ hàng khác)', async () => {
        const m = makeMobile(fx);
        await m._salable_products();
        assert.equal(m._captured.priceOpts.owner, 3);
        assert.equal(m._captured.priceOpts.sale_price, 5);
    });
});
