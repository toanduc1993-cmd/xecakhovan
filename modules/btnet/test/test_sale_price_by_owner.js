const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { salePriceForOwner } = require('../lib/sale_price');
const BtnetProduct = require('../models/bt.product');
const BtnetSaleman = require('../models/bt.saleman');

/* Báo cáo 58 — bug PROD: CVKD 2 chủ hàng [81 Đà Nẵng, 73 Phú Thọ], chọn 73
 * nhưng nhận bảng giá 84 của storers[0]=81. Cấu hình thật:
 *   bt.saleman.sale_price.81 = 84 · bt.saleman.sale_price = 65 · .73 KHÔNG có */
const PROD_SETTINGS = { 'bt.saleman.sale_price': 65, 'bt.saleman.sale_price.81': 84 };
const STORER_NAMES = { 73: 'Phú Thọ', 81: 'Đà Nẵng', 95: 'BTCom Home' };

function makeLogger(warns) {
    return { info() {}, debug() {}, error() {},
        warn(...args) { if (warns) warns.push(args); } };
}
function makeDb(fx, models = {}) {
    const base = {
        'res.setting': { readInt: async (id, def) => (fx.settings && fx.settings[id] != null ? fx.settings[id] : def) },
        'wh.storer': { findById: async (id) => (STORER_NAMES[id] ? { id, name: STORER_NAMES[id] } : null) },
        ...models,
    };
    return {
        pool: {}, app: { logger: makeLogger(fx.warns) },
        getModel: (n) => {
            if (!base[n]) throw new Error('test mock thiếu model ' + n);
            const mm = base[n];
            if (!mm.columns) mm.columns = [];
            if (!mm.tableName) mm.tableName = n.replace(/\./g, '_');
            return mm;
        },
    };
}

describe('lib/sale_price · salePriceForOwner — một nguồn duy nhất quyết định bảng giá', () => {
    it('owner có setting riêng → dùng setting riêng, KHÔNG cảnh báo', async () => {
        const warns = [];
        const db = makeDb({ settings: PROD_SETTINGS, warns });
        assert.equal(await salePriceForOwner(db, 81, db.app.logger), 84);
        assert.equal(warns.length, 0);
    });
    it('🔺 fallback KÊU TO: owner chưa có setting → dùng bảng giá CHUNG + log cảnh báo kèm TÊN chủ hàng', async () => {
        const warns = [];
        const db = makeDb({ settings: PROD_SETTINGS, warns });
        assert.equal(await salePriceForOwner(db, 73, db.app.logger), 65);
        assert.equal(warns.length, 1);
        const [meta, msg] = warns[0];
        assert.equal(meta.owner, 73);
        assert.equal(meta.fallback, 65);
        assert.match(msg, /Phú Thọ/);          // tên chủ hàng — vận hành đọc là biết gán gì
        assert.match(msg, /BẢNG GIÁ MẶC ĐỊNH \(65\)/);
    });
    it('🔺 cả setting riêng lẫn global đều KHÔNG có → ném lỗi (không đoán), lỗi kèm tên chủ hàng', async () => {
        const db = makeDb({ settings: {} });
        await assert.rejects(() => salePriceForOwner(db, 73, db.app.logger), /Phú Thọ.*chưa có bảng giá.*quản trị viên/);
    });
    it('thiếu owner → ném lỗi ngay', async () => {
        const db = makeDb({ settings: PROD_SETTINGS });
        await assert.rejects(() => salePriceForOwner(db, null, db.app.logger), /Thiếu chủ hàng/);
    });
    it('tra tên chủ hàng lỗi → vẫn chạy, báo bằng #id', async () => {
        const warns = [];
        const db = makeDb({ settings: { 'bt.saleman.sale_price': 65 }, warns },
            { 'wh.storer': { findById: async () => { throw new Error('db down'); } } });
        assert.equal(await salePriceForOwner(db, 73, db.app.logger), 65);
        assert.match(warns[0][1], /#73/);
    });
});

describe('bt.product.search_by_sale_price — BE tự quyết theo owner, KHÔNG tin App', () => {
    function makeProduct(fx) {
        const captured = {};
        const db = makeDb(fx, {
            'sale.price': { products: async (dom, opts) => { captured.opts = opts; return fx.priceProducts || []; } },
            'product.units': { search: async () => [] },
        });
        const m = new BtnetProduct(db);
        m._captured = captured;
        return m;
    }
    it('🔺 BUG GỐC: storers=[81,73], chọn owner=73 → bảng giá của 73 (fallback 65), KHÔNG phải 84 của storers[0]', async () => {
        const m = makeProduct({ settings: PROD_SETTINGS });
        await m.search_by_sale_price({ owner: 73, q: '', offset: 0, limit: 20 });
        assert.equal(m._captured.opts.sale_price, 65);
        assert.equal(m._captured.opts.owner, 73);
    });
    it('🔺 App bản cũ gửi kèm sale_price=84 SAI → BỎ QUA, dùng bảng giá của owner, KHÔNG ném lỗi', async () => {
        const m = makeProduct({ settings: PROD_SETTINGS });
        await m.search_by_sale_price({ owner: 73, sale_price: 84 });
        assert.equal(m._captured.opts.sale_price, 65); // không phải 84 App gửi
    });
    it('chọn owner=81 (có setting riêng) → nhận 84 — đúng, đang bán cho Đà Nẵng', async () => {
        const m = makeProduct({ settings: PROD_SETTINGS });
        await m.search_by_sale_price({ owner: 81, sale_price: 84 });
        assert.equal(m._captured.opts.sale_price, 84);
    });
    it('🔺 REGRESSION 1 chủ hàng: owner duy nhất có setting riêng, App gửi đúng giá đó → y hệt trước khi sửa', async () => {
        const m = makeProduct({ settings: { 'bt.saleman.sale_price': 65, 'bt.saleman.sale_price.95': 70 } });
        // Trước: .95=70 > 0 và opts.sale_price=70 khớp → dùng 70. Sau: helper trả 70. Y HỆT.
        await m.search_by_sale_price({ owner: 95, sale_price: 70 });
        assert.equal(m._captured.opts.sale_price, 70);
    });
});

describe('bt.saleman.create_order — LUÔN quyết bảng giá theo order.owner (chặn đơn sai giá)', () => {
    function makeSaleman(fx) {
        const captured = {};
        const db = makeDb(fx, {
            'sale.order': {
                STATUS: { CANCELED: -1, CONFIRMED: 2 },
                write: async (data) => { captured.order = data; return { id: 1001, ...data }; },
                set_status: async () => {},
                remove: async () => {},
            },
            'wh.customer': { findById: async (id) => ({ id, name: 'KH Test', billing_name: 'KH', address: 'HN', contact_number: '0900' }) },
        });
        const m = new BtnetSaleman(db);
        m.context = { user: { id: 7, username: 'sale7', name: 'Sale 7', party_id: 99 } };
        m.check_product_availability = async () => true; // ngoài phạm vi test bảng giá
        m._captured = captured;
        return m;
    }
    const LINES = [{ product: 1, quantity: 2, price: 10, unit: 1 }];

    it('🔺 QUAN TRỌNG NHẤT: owner=73 (chưa setting), App gửi sale_price=84 → đơn ghi 65, KHÔNG phải 84', async () => {
        const warns = [];
        const m = makeSaleman({ settings: PROD_SETTINGS, warns });
        await m.create_order({ customer: 5, owner: 73, sale_price: 84, lines: LINES, notes: '' });
        assert.equal(m._captured.order.sale_price, 65); // trước khi sửa: đơn ghi 84 (bảng giá Đà Nẵng)
        // Chỉ đếm cảnh báo BẢNG GIÁ (mock không có rt.customer.ext → A4 cũng warn 1 lần, ngoài phạm vi test này)
        assert.equal(warns.filter((w) => /BẢNG GIÁ MẶC ĐỊNH/.test(w[1])).length, 1); // fallback vẫn kêu to cả khi tạo đơn
    });
    it('App KHÔNG gửi sale_price (bản mới 59B) → vẫn tạo được đơn, BE tự quyết', async () => {
        const m = makeSaleman({ settings: PROD_SETTINGS });
        await m.create_order({ customer: 5, owner: 81, lines: LINES, notes: '' });
        assert.equal(m._captured.order.sale_price, 84);
    });
    it('🔺 REGRESSION 1 chủ hàng có setting riêng → ghi đè y hệt trước khi sửa', async () => {
        const m = makeSaleman({ settings: { 'bt.saleman.sale_price': 65, 'bt.saleman.sale_price.95': 70 } });
        await m.create_order({ customer: 5, owner: 95, sale_price: 70, lines: LINES, notes: '' });
        assert.equal(m._captured.order.sale_price, 70);
    });
    it('owner không có bảng giá nào (cả global) → ném lỗi, KHÔNG tạo đơn giá đoán', async () => {
        const m = makeSaleman({ settings: {} });
        await assert.rejects(
            () => m.create_order({ customer: 5, owner: 73, sale_price: 84, lines: LINES, notes: '' }),
            /chưa có bảng giá/);
        assert.equal(m._captured.order, undefined); // Order.write chưa từng được gọi
    });
});

describe('bt.saleman.profile — deprecate sale_price, bỏ storers[0]', () => {
    it('vẫn trả đủ storers; sale_price = null (App cũ parse không vỡ, KHÔNG được dùng)', async () => {
        const storers = [{ id: 81, name: 'Đà Nẵng' }, { id: 73, name: 'Phú Thọ' }];
        const db = makeDb({ settings: PROD_SETTINGS }, {
            'wh.warehouse.user': { mine: async () => [{ id: 1 }] },
            'wh.storer.user': { mine: async () => storers },
            'res.party': { findById: async () => ({ mobile: '0900' }) },
        });
        const m = new BtnetSaleman(db);
        m.context = { user: { id: 7, name: 'Sale 7', email: 's@x.vn', party_id: 99 } };
        const r = await m.profile();
        assert.deepEqual(r.storers, storers);          // App vẫn có danh sách để CHỌN chủ hàng
        assert.equal(r.sale_price, null);              // KHÔNG còn suy từ storers[0]
    });
});
