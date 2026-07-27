const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const BtnetSaleman = require('../models/bt.saleman');

/* 63A BE-7 Mức 1 — check_product_availability kiểm theo SP LẺ cộng dồn.
 * Kịch bản gốc: dầu tồn 100; 50×comboA(2 dầu) + 1×comboB(4 dầu) = cầu 104 → phải CHẶN
 * (trước khi vá: so theo mã combo ảo + qty_base undefined → lọt). */
const logger = { info() {}, debug() {}, warn() {}, error() {} };

function makeSaleman(fx) {
    const captured = {};
    const models = {
        'product.combo': { search: async () => fx.comboRows || [] },
        product: {
            search: async () => fx.productRows || [],
            check_unit: async () => false,
        },
        'sale.order': {
            STATUS: { CONFIRMED: 20, CANCELED: 90 },
            check_availability: async (orderId, owner, ids, opts) => {
                captured.avail = { orderId, owner, ids: [...ids].sort((a, b) => a - b), opts };
                return fx.availability || {};
            },
            write: async (data) => { captured.written = data; return { id: 1001, ...data }; },
            remove: async (d) => { captured.removed = d; },
            set_status: async (id, st) => { captured.confirmed = { id, st }; },
        },
        'wh.customer': { findById: async (id) => ({ id, name: 'KH', billing_name: 'KH', address: 'HN', contact_number: '09' }) },
        // Bảng giá CHUNG có giá trị: tương thích cả 2 thế giới — nhánh 59A (create_order
        // LUÔN quyết bảng giá theo owner qua salePriceForOwner → cần global fallback,
        // thiếu là ném lỗi trước khi tới lưới tồn) lẫn nhánh gốc (không đọc key này).
        'res.setting': {
            readInt: async (id, def) => (id === 'bt.saleman.sale_price' ? 65 : (def || 0)),
            readBool: async (id) => !!(fx.settingBools && fx.settingBools[id]),
        },
        'wh.storer': { findById: async (id) => ({ id, name: 'Chủ hàng ' + id }) },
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
    const m = new BtnetSaleman(db);
    m.context = { user: { id: 7, username: 'sale7', party_id: 99 } };
    m._captured = captured;
    return m;
}

const COMBOS = [
    { product: 50, item: 101, quantity: 2 }, // combo A = 2 dầu
    { product: 51, item: 101, quantity: 4 }, // combo B = 4 dầu
];

describe('63A BE-7 Mức 1 · check_product_availability — SP lẻ cộng dồn, lưới an toàn', () => {
    it('🔺 TRANH CHẤP: dầu tồn 100; 50×A + 1×B (cầu 104) → CHẶN, nêu rõ dầu thiếu (trước vá: lọt)', async () => {
        const m = makeSaleman({
            comboRows: COMBOS,
            availability: { 101: { instock: 100, pending: 0 } },
            productRows: [{ id: 101, code: 'DAU', name: 'Dầu ăn' }],
        });
        const r = await m.check_product_availability(0, 73, [
            { product: 50, quantity: 50 },
            { product: 51, quantity: 1 },
        ]);
        assert.notEqual(r, true);
        assert.equal(r.ok, false);
        assert.equal(r.shortages.length, 1);
        assert.deepEqual(r.shortages[0], { product: 101, need: 104, available: 100, code: 'DAU', name: 'Dầu ăn' });
        assert.match(r.message, /Dầu ăn cần 104, còn 100/);
        // cầu dầu so MỘT LẦN trên tổng cộng dồn — query tồn đúng tập SP lẻ
        assert.deepEqual(m._captured.avail.ids, [101]);
        assert.equal(m._captured.avail.opts.count_former_pending, true);
    });
    it('đủ tồn (50×A + 1×B, dầu 104) → true', async () => {
        const m = makeSaleman({
            comboRows: COMBOS,
            availability: { 101: { instock: 104, pending: 0 } },
        });
        const r = await m.check_product_availability(0, 73, [
            { product: 50, quantity: 50 },
            { product: 51, quantity: 1 },
        ]);
        assert.equal(r, true);
    });
    it('khả dụng trừ pending (count_former_pending): tồn 104 nhưng pending 1 → chặn', async () => {
        const m = makeSaleman({
            comboRows: COMBOS,
            availability: { 101: { instock: 104, pending: 1 } },
        });
        const r = await m.check_product_availability(0, 73, [
            { product: 50, quantity: 50 },
            { product: 51, quantity: 1 },
        ]);
        assert.equal(r.ok, false);
        assert.equal(r.shortages[0].available, 103);
    });
    it('SP thường trộn combo: 2×A(2 dầu) + mua lẻ 3 dầu → cầu 7, tồn 6 → chặn; tồn 7 → qua', async () => {
        const fx = { comboRows: COMBOS.slice(0, 1) };
        const lines = [{ product: 50, quantity: 2 }, { product: 101, quantity: 3 }];
        const mThieu = makeSaleman({ ...fx, availability: { 101: { instock: 6, pending: 0 } } });
        assert.equal((await mThieu.check_product_availability(0, 73, lines)).ok, false);
        const mDu = makeSaleman({ ...fx, availability: { 101: { instock: 7, pending: 0 } } });
        assert.equal(await mDu.check_product_availability(0, 73, lines), true);
    });
    it('giỏ rỗng/không dòng hợp lệ → true (không query tồn)', async () => {
        const m = makeSaleman({ comboRows: [] });
        assert.equal(await m.check_product_availability(0, 73, []), true);
        assert.equal(m._captured.avail, undefined);
    });
});

describe('63A BE-7 Mức 1 · create_order đi qua lưới an toàn', () => {
    const ORDER = {
        customer: 5, owner: 73, sale_price: 65, notes: '',
        lines: [
            { product: 50, quantity: 50, price: 10, unit: null },
            { product: 51, quantity: 1, price: 40, unit: null },
        ],
    };
    it('🔺 vượt tồn SP lẻ → XOÁ đơn vừa ghi + ném lỗi kèm SP thiếu', async () => {
        const m = makeSaleman({
            comboRows: COMBOS,
            availability: { 101: { instock: 100, pending: 0 } },
            productRows: [{ id: 101, code: 'DAU', name: 'Dầu ăn' }],
        });
        await assert.rejects(() => m.create_order({ ...ORDER }), /không đủ tồn.*Dầu ăn cần 104, còn 100/);
        assert.deepEqual(m._captured.removed, [['id', '=', 1001]]); // không để đơn mồ côi
        assert.equal(m._captured.confirmed, undefined);
    });
    it('đủ tồn → đơn được xác nhận, không xoá', async () => {
        const m = makeSaleman({
            comboRows: COMBOS,
            availability: { 101: { instock: 104, pending: 0 } },
        });
        const r = await m.create_order({ ...ORDER });
        assert.equal(r.id, 1001);
        assert.equal(m._captured.confirmed.id, 1001);
        assert.equal(m._captured.removed, undefined);
    });
});

describe('Công tắc bt.member.skip_stock_check — App Member đặt đơn không kiểm tồn', () => {
    const SETTING = 'bt.member.skip_stock_check';
    const ORDER = {
        customer: 5, owner: 73, sale_price: 65, notes: '',
        lines: [
            { product: 50, quantity: 50, price: 10, unit: null },
            { product: 51, quantity: 1, price: 40, unit: null },
        ],
    };
    const THIEU_TON = {
        comboRows: COMBOS,
        availability: { 101: { instock: 100, pending: 0 } }, // cầu 104 > tồn 100
        productRows: [{ id: 101, code: 'DAU', name: 'Dầu ăn' }],
    };
    it('🔺 member + BẬT + thiếu tồn → đơn vẫn tạo, tự xác nhận, KHÔNG query tồn', async () => {
        const m = makeSaleman({ ...THIEU_TON, settingBools: { [SETTING]: true } });
        const r = await m.create_order({ ...ORDER, channel: 'bt.member' });
        assert.equal(r.id, 1001);
        assert.equal(m._captured.confirmed.id, 1001);
        assert.equal(m._captured.removed, undefined);
        assert.equal(m._captured.avail, undefined); // bỏ hẳn lưới kiểm — không gọi check_availability
    });
    it('member + TẮT + thiếu tồn → vẫn chặn như cũ (xoá đơn + ném lỗi)', async () => {
        const m = makeSaleman({ ...THIEU_TON, settingBools: { [SETTING]: false } });
        await assert.rejects(() => m.create_order({ ...ORDER, channel: 'bt.member' }), /không đủ tồn/);
        assert.deepEqual(m._captured.removed, [['id', '=', 1001]]);
    });
    it('saleman + BẬT + thiếu tồn → công tắc KHÔNG ảnh hưởng kênh Saleman, vẫn chặn', async () => {
        const m = makeSaleman({ ...THIEU_TON, settingBools: { [SETTING]: true } });
        await assert.rejects(() => m.create_order({ ...ORDER }), /không đủ tồn/);
        assert.deepEqual(m._captured.removed, [['id', '=', 1001]]);
    });
});
