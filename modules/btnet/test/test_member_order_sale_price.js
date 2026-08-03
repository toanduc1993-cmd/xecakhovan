const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const BtnetSaleman = require('../models/bt.saleman');
const BtMemberOrder = require('../models/bt.member.order');

/* BUG PROD (App Member): đặt hàng lỗi
 *   create_order → {"code":"EXECUTE_ERROR","message":"Cannot find sale.price with id 63"}
 * Cấu hình thật: bảng giá KHU VỰC × NHÓM của member = 93 (catalog + preview đều hiển thị theo 93),
 * nhưng bt.saleman.create_order LUÔN suy bảng giá từ setting theo chủ hàng (kênh Saleman) →
 * bt.saleman.sale_price.<owner> = 63, một bảng giá ĐÃ BỊ XÓA → sale.order.write ném "Cannot find".
 * Kể cả khi 63 còn tồn tại thì đơn vẫn ghi SAI bảng giá so với giá member đã thấy khi đặt.
 *
 * Sửa: bt.member.order đặt bảng giá đã phân giải vào CONTEXT (member_sale_price) —
 * bt.saleman.create_order ưu tiên nó; kênh Saleman giữ nguyên hành vi cũ. */

// Chủ hàng 7 trỏ bảng giá 63 (đã xóa) — đúng như cấu hình PROD gây lỗi.
const SETTINGS = { 'bt.saleman.sale_price': 65, 'bt.saleman.sale_price.7': 63 };
const MEMBER_SALE_PRICE = 93; // bảng giá (khu vực 1 × nhóm 100) — member thấy giá này
const LINES = [{ product: 1, quantity: 2, price: 10, unit: 1 }];

const EXISTING_SALE_PRICES = [93, 65]; // 63 KHÔNG có → mô phỏng findById ném lỗi

function makeDb(fx, models = {}) {
    const captured = {};
    const base = {
        'res.setting': {
            readInt: async (id, def) => (fx.settings[id] != null ? fx.settings[id] : def),
            // Công tắc bỏ kiểm tồn App Member — mặc định TẮT trong bộ test bảng giá.
            readBool: async (id) => fx.settings[id] === true,
        },
        'wh.storer': { findById: async (id) => ({ id, name: 'Kho ' + id }) },
        'wh.customer': { findById: async (id) => ({ id, name: 'KH Test', billing_name: 'KH', address: 'HN', contact_number: '0900' }) },
        'sale.order': {
            STATUS: { CANCELED: -1, APPROVED: 1, CONFIRMED: 2 },
            write: async (data) => {
                // sale.order.write phân giải bảng giá — id không tồn tại thì ném y như PROD.
                if (!EXISTING_SALE_PRICES.includes(Number(data.sale_price))) {
                    throw new Error(`Cannot find sale.price with id ${data.sale_price}`);
                }
                captured.order = data;
                // write() thật CHỈ trả { id, meta } — không có code. Giữ đúng vậy để test
                // bắt được nếu ai đó lại tưởng write trả cả bản ghi.
                return { id: 1001, meta: { row_count: 1 } };
            },
            // Đọc lại mã đơn sau khi tạo (App hiện MÃ ĐƠN, không hiện id).
            findById: async (id) => ({ id, code: 'SO-2026-0042', status: 2, ...captured.order }),
            set_status: async () => {},
            remove: async () => {},
        },
        ...models,
    };
    const db = {
        pool: {}, app: { getContext: () => null, logger: { info() {}, debug() {}, error() {}, warn(...a) { (fx.warns || []).push(a); } } },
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

function makeSaleman(db, context) {
    const m = new BtnetSaleman(db);
    m.context = context;
    m.check_product_availability = async () => true; // ngoài phạm vi test bảng giá
    return m;
}

describe('bt.saleman.create_order · bảng giá theo KÊNH (member vs saleman)', () => {
    it('🔺 BUG GỐC: context.member_sale_price=93 → đơn ghi 93, KHÔNG phải 63 của setting chủ hàng', async () => {
        const db = makeDb({ settings: SETTINGS });
        const m = makeSaleman(db, { user: { id: 10, username: 'member10' }, member_sale_price: MEMBER_SALE_PRICE });
        await m.create_order({ customer: 5, owner: 7, lines: LINES, notes: '' });
        assert.equal(db._captured.order.sale_price, MEMBER_SALE_PRICE);
    });

    it('🔺 REGRESSION kênh Saleman: KHÔNG có member_sale_price → vẫn quyết theo chủ hàng (y hệt trước)', async () => {
        const db = makeDb({ settings: { 'bt.saleman.sale_price': 65, 'bt.saleman.sale_price.7': 93 } });
        const m = makeSaleman(db, { user: { id: 7, username: 'sale7' } });
        await m.create_order({ customer: 5, owner: 7, sale_price: 65, lines: LINES, notes: '' });
        assert.equal(db._captured.order.sale_price, 93); // App gửi 65 vẫn bị bỏ qua
    });

    it('member_sale_price = 0/null (chưa phân giải được) → KHÔNG nuốt lỗi, rơi về quyết theo chủ hàng', async () => {
        const db = makeDb({ settings: { 'bt.saleman.sale_price': 65 } });
        const m = makeSaleman(db, { user: { id: 10, username: 'member10' }, member_sale_price: 0 });
        await m.create_order({ customer: 5, owner: 7, lines: LINES, notes: '' });
        assert.equal(db._captured.order.sale_price, 65);
    });
});

describe('bt.member.order.create_order · đơn ghi ĐÚNG bảng giá khu vực × nhóm', () => {
    function memberDb(fx) {
        const db = makeDb(fx, {
            'bt.member.account': {
                async first() { return { id: 1, user_id: 10, customer_id: 1, group_id: 100, current_region_id: 1 }; },
            },
            'bt.member.region': { async search() { return [{ id: 1, customer_id: 1, region_id: 1 }]; } },
            'bt.region': {
                async search() { return [{ id: 1, code: 'R1', name: 'Khu vực 1', status: 'active', storer_id: 7, warehouse_id: 3 }]; },
            },
            'bt.region.group.price': {
                async search() {
                    return [{ id: 1, region_id: 1, group_id: 100, sale_price_id: MEMBER_SALE_PRICE, from_date: '2020-01-01', to_date: null }];
                },
            },
            // create_order kiểm địa chỉ QUA delivery_contact (vừa xác thực sở hữu, vừa lấy người
            // nhận): null = địa chỉ không thuộc member. Trả liên hệ rỗng ⇒ fallback về KH như cũ.
            'bt.member.address': { delivery_contact: async () => ({ contact_name: '', contact_number: '' }) },
        });
        // bt.saleman thật (không stub) — đây chính là đoạn code từng ghi đè bảng giá.
        const salemanFactory = (context) => makeSaleman(db, context);
        const inner = db.getModel;
        db.getModel = (n, context) => (n === 'bt.saleman' ? salemanFactory(context) : inner(n, context));
        return db;
    }

    it('🔺 BUG PROD: đặt hàng KHÔNG còn ném "Cannot find sale.price with id 63"; đơn ghi bảng giá 93', async () => {
        const db = memberDb({ settings: SETTINGS });
        const m = new BtMemberOrder(db);
        m.context = { user: { id: 10, username: 'member10' } }; // `user` là getter → set qua context
        const order = await m.create_order({ lines: LINES, address: 42, notes: 'ghi chú' });
        assert.equal(db._captured.order.sale_price, MEMBER_SALE_PRICE);
        assert.equal(db._captured.order.customer, 1);   // isolation: ép theo member đăng nhập
        assert.equal(db._captured.order.owner, 7);      // owner theo khu vực
        assert.equal(order.id, 1001);
    });

    it('trả về MÃ ĐƠN cho App (write chỉ trả id) — App không hiện id kỹ thuật', async () => {
        const db = memberDb({ settings: SETTINGS });
        const m = new BtMemberOrder(db);
        m.context = { user: { id: 10, username: 'member10' } };
        const order = await m.create_order({ lines: LINES, address: 42 });
        assert.equal(order.code, 'SO-2026-0042');
        assert.equal(order.id, 1001);
    });

    it('client cố truyền sale_price → BỎ QUA, vẫn dùng bảng giá khu vực × nhóm', async () => {
        const db = memberDb({ settings: SETTINGS });
        const m = new BtMemberOrder(db);
        m.context = { user: { id: 10, username: 'member10' } };
        await m.create_order({ lines: LINES, address: 42, sale_price: 63, customer: 999 });
        assert.equal(db._captured.order.sale_price, MEMBER_SALE_PRICE);
        assert.equal(db._captured.order.customer, 1);
    });
});
