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
        assert.equal(r.price_source, 'sale_price');
        assert.equal(r.products.length, 1);
        assert.equal(r.products[0].code, 'COMBO1');
        assert.equal(r.products[0].list_price, 2785000, 'giá phải là giá bảng giá, không phải 0đ');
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

describe('Bảng giá cho CVKD · thôi nuốt lỗi (BE-2)', () => {
    it('products() lỗi lý do khác → log mức ERROR đủ ngữ cảnh + price_source=fallback + price_error', async () => {
        const m = makeMobile({
            settings: { 'bt.saleman.sale_price': 5 },
            storers: [{ id: 3 }],
            priceError: 'DB chết bất thình lình',
        });
        const r = await m._salable_products();
        assert.equal(r.price_source, 'fallback');
        assert.match(r.price_error, /DB chết/);
        assert.equal(r.products[0].code, 'BIA'); // fallback SP thô — hành vi giữ nguyên
        assert.equal(m._captured.errorLogs.length, 1, 'phải log mức error, không phải warn');
        const log = m._captured.errorLogs[0].o;
        assert.equal(log.user, 'linhht');
        assert.equal(log.owner, 3);
        assert.equal(log.sale_price, 5);
        assert.match(log.err, /DB chết/);
    });
    it('CHƯA cấu hình bảng giá (sale_price=0) → fallback bình thường, KHÔNG phải lỗi (price_error=null)', async () => {
        const m = makeMobile({ settings: {}, storers: [{ id: 3 }] });
        const r = await m._salable_products();
        assert.equal(r.price_source, 'fallback');
        assert.equal(r.price_error, null);
        assert.equal(m._captured.errorLogs.length, 0);
    });
});

describe('Bảng giá cho CVKD · sync_bootstrap phơi cờ cho App', () => {
    it('bootstrap chứa price_source + price_error ở top-level', async () => {
        const m = makeMobile({
            settings: { 'bt.saleman.sale_price': 5 },
            storers: [{ id: 3 }],
            priceError: 'hỏng',
        });
        m._rules = async () => ({});
        m._my_route_ids = async () => [];
        const empty = await m.sync_bootstrap({});
        // Không có tuyến → bootstrap rỗng nhưng vẫn phải có cờ (App cần biết trạng thái giá).
        assert.ok('price_source' in empty, 'bootstrap rỗng cũng phải có price_source');
    });
});
