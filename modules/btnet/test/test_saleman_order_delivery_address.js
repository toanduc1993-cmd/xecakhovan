const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const BtnetSaleman = require('../models/bt.saleman');

/**
 * A4 (đợt 2 DMS) — bt.saleman.create_order chép (SNAPSHOT) rt_customer_ext.delivery_address
 * vào sale_order.delivery_address lúc tạo đơn. KH đổi địa chỉ sau → đơn cũ giữ nguyên
 * (bản chất snapshot: đơn lưu text, không tham chiếu). KH không có → null, không lỗi.
 */
const LINES = [{ product: 1, quantity: 2, price: 10, unit: 1 }];

function makeDb(fx) {
    const captured = {};
    const base = {
        'res.setting': {
            readInt: async (id, def) => (fx.settings && fx.settings[id] != null ? fx.settings[id] : def),
            readBool: async () => false,
        },
        'wh.storer': { findById: async (id) => ({ id, name: 'Kho ' + id }) },
        'wh.customer': { findById: async (id) => ({ id, name: 'KH Test', billing_name: 'KH', address: 12, contact_number: '0900' }) },
        'sale.order': {
            STATUS: { CANCELED: -1, APPROVED: 1, CONFIRMED: 2 },
            write: async (data) => { captured.order = data; return { id: 1001, meta: { row_count: 1 } }; },
            findById: async (id) => ({ id, code: 'SO-1', status: 2, ...captured.order }),
            set_status: async () => {},
            remove: async () => {},
        },
    };
    if (fx.ext !== undefined) {
        base['rt.customer.ext'] = {
            first: async (dom) => { captured.extDomain = dom; return fx.ext; },
        };
    }
    const db = {
        pool: {}, app: { getContext: () => null, logger: { info() {}, debug() {}, error() {}, warn(...a) { (fx.warns = fx.warns || []).push(a); } } },
        getModel: (n, context) => {
            const m = base[n];
            if (!m) throw new Error('test mock thiếu model ' + n);
            if (!m.columns) m.columns = [];
            if (!m.tableName) m.tableName = n.replace(/\./g, '_');
            return context ? Object.assign(Object.create(m), { context }) : m;
        },
    };
    db._captured = captured;
    return db;
}

function makeSaleman(fx) {
    const db = makeDb(fx);
    const m = new BtnetSaleman(db);
    m.context = { user: { id: 7, username: 'sale7' } };
    m.check_product_availability = async () => true;
    return { m, db, fx };
}

const SETTINGS = { 'bt.saleman.sale_price': 65 };

describe('A4 · bt.saleman.create_order snapshot địa chỉ giao hàng', () => {
    it('KH có rt_customer_ext.delivery_address → đơn lưu ĐÚNG text đó (đọc theo customer của đơn)', async () => {
        const { m, db } = makeSaleman({ settings: SETTINGS, ext: { delivery_address: 'Ngõ 5, chợ Mạn Lạn, giao sau 9h' } });
        await m.create_order({ customer: 5, owner: 7, lines: LINES, notes: '' });
        assert.equal(db._captured.order.delivery_address, 'Ngõ 5, chợ Mạn Lạn, giao sau 9h');
        assert.deepEqual(db._captured.extDomain[0], ['customer', '=', 5]);
        // shipping_address (FK địa chỉ hành chính) vẫn như cũ — 2 trường tách biệt
        assert.equal(db._captured.order.shipping_address, 12);
    });
    it('SNAPSHOT: KH đổi địa chỉ sau khi tạo → đơn cũ giữ nguyên (đơn lưu text, không tham chiếu)', async () => {
        const fx = { settings: SETTINGS, ext: { delivery_address: 'Địa chỉ CŨ' } };
        const { m, db } = makeSaleman(fx);
        await m.create_order({ customer: 5, owner: 7, lines: LINES, notes: '' });
        const first = db._captured.order.delivery_address;
        fx.ext.delivery_address = 'Địa chỉ MỚI'; // KH sửa hồ sơ
        assert.equal(first, 'Địa chỉ CŨ');
        // Đơn tạo SAU khi đổi mới thấy địa chỉ mới
        await m.create_order({ customer: 5, owner: 7, lines: LINES, notes: '' });
        assert.equal(db._captured.order.delivery_address, 'Địa chỉ MỚI');
    });
    it('KH không có địa chỉ giao hàng (ext null / rỗng) → delivery_address null, KHÔNG lỗi', async () => {
        const a = makeSaleman({ settings: SETTINGS, ext: null });
        await a.m.create_order({ customer: 5, owner: 7, lines: LINES, notes: '' });
        assert.equal(a.db._captured.order.delivery_address, null);
        const b = makeSaleman({ settings: SETTINGS, ext: { delivery_address: '   ' } });
        await b.m.create_order({ customer: 5, owner: 7, lines: LINES, notes: '' });
        assert.equal(b.db._captured.order.delivery_address, null);
    });
    it('thiếu model rt.customer.ext (kênh khác/test) → null + cảnh báo, không chặn tạo đơn', async () => {
        const { m, db, fx } = makeSaleman({ settings: SETTINGS }); // không đăng ký rt.customer.ext
        await m.create_order({ customer: 5, owner: 7, lines: LINES, notes: '' });
        assert.equal(db._captured.order.delivery_address, null);
        assert.ok(fx.warns && fx.warns.length >= 1);
    });
    it('text dài hơn 1250 (cột varchar) → CẮT 1250, đơn vẫn tạo (App gửi lẫn từ ext)', async () => {
        const long = 'A'.repeat(1300);
        const a = makeSaleman({ settings: SETTINGS, ext: { delivery_address: long } });
        await a.m.create_order({ customer: 5, owner: 7, lines: LINES, notes: '' });
        assert.equal(a.db._captured.order.delivery_address.length, 1250);
        const b = makeSaleman({ settings: SETTINGS, ext: null });
        await b.m.create_order({ customer: 5, owner: 7, lines: LINES, notes: '', delivery_address: long });
        assert.equal(b.db._captured.order.delivery_address.length, 1250);
    });
    it('App gửi delivery_address (sale sửa tại chỗ) → ưu tiên giá trị gửi (trim), bỏ qua ext', async () => {
        const { m, db } = makeSaleman({ settings: SETTINGS, ext: { delivery_address: 'Từ hồ sơ' } });
        await m.create_order({ customer: 5, owner: 7, lines: LINES, notes: '', delivery_address: '  Giao tại kho phụ  ' });
        assert.equal(db._captured.order.delivery_address, 'Giao tại kho phụ');
        assert.equal(db._captured.extDomain, undefined); // không cần đọc ext
    });
});
