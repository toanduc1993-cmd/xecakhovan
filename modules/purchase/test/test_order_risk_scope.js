const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const PurchaseOrderRisk = require('../models/pu.order.risk');
const auth = require('../auth');

/**
 * Hàng rào của trang kiểm soát rủi ro tồn kho.
 *
 * lilog không có tenant_id — trục cô lập dữ liệu là CHỦ HÀNG (wh_storer) + NCC, cưỡng chế
 * trong pu.order._search(). Trang này vì thế BẮT BUỘC đọc đơn qua model pu.order chứ không
 * query thẳng pu_order, nếu không sẽ thành đường vòng đọc được đơn của chủ hàng khác.
 * Tương tự với giá nhập: pu.order.line.search() đã ẩn giá cho user thiếu pu_view_price.
 */

const ORDER = {
    id: 846, code: 'PO-001', status: 1, owner: 5, supplier: 3,
    supplier_name: 'NCC A', expected_delivery: null, destination: 2,
};

/** Dựng một `this` giả cho prototype — không cần db thật. */
function ctx(opts) {
    const o = opts || {};
    const calls = { getModel: [], purchasing: [], availability: [], sql: [] };
    const order = o.order === undefined ? ORDER : o.order;

    const self = Object.create(PurchaseOrderRisk.prototype);
    self.context = { user: { id: 7, username: 'nv', party_id: 30 } };
    Object.defineProperty(self, 'user', { value: self.context.user });
    self.log = { warn() {}, debug() {} };
    self._user_can = (action) => (o.can_view_price !== false) || action !== auth.VIEW_PRICE;

    // chặn mọi SQL thô: test không có db, đồng thời soi xem có ai lén đọc pu_order không
    self._query = async (text) => { calls.sql.push(text); return []; };
    self._stock = async () => (o.stock || []);
    self._held = async () => (o.held || []);
    self._velocity = async () => (o.velocity || []);
    self._products = async () => (o.products || [{ product: 11, code: 'SP1', name: 'Sản phẩm 1', is_combo: false, items_per_box: 1, life_time: 12, unit_name: 'cái' }]);
    self._last_purchase = async () => (o.last || []);
    self._sold_since = async () => (o.sold || []);

    self.db = {
        getModel(name, context) {
            calls.getModel.push({ name, scoped: context === self.context });
            if (name === 'res.setting') return { read_to_object: async () => (o.settings || {}) };
            if (name === 'pu.order') return { first: async () => order };
            if (name === 'pu.order.line') return { search: async () => (o.lines || [{ id: 1, product: 11, qty_base: 100, quantity: 10, price: 1000 }]) };
            if (name === 'pu.source') {
                return { count_purchasing: async (owner, products, exclude) => { calls.purchasing.push({ owner, products, exclude }); return o.purchasing || {}; } };
            }
            if (name === 'sale.order') {
                return { check_availability: async (oid, owner, products) => { calls.availability.push({ oid, owner, products }); return o.availability || {}; } };
            }
            throw new Error('getModel bất ngờ: ' + name);
        },
    };
    self._calls = calls;
    return self;
}

describe('pu.order.risk · phạm vi chủ hàng', () => {
    it('đọc đơn qua model pu.order có context user — không query thẳng pu_order', async () => {
        const self = ctx();
        await self.analyze(846);
        const call = self._calls.getModel.find((c) => c.name === 'pu.order');
        assert.ok(call, 'phải nạp đơn qua model pu.order');
        assert.equal(call.scoped, true, 'phải truyền context user để pu.order._search lọc phạm vi');
        for (const sql of self._calls.sql) {
            assert.ok(!/FROM\s+pu_order\b/i.test(sql), 'không được SELECT thẳng từ pu_order: ' + sql);
        }
    });

    it('đơn ngoài phạm vi (model không trả về) → ném lỗi, không lộ số', async () => {
        const self = ctx({ order: null });
        await assert.rejects(() => self.analyze(846), /không có quyền xem|Không tìm thấy/);
    });

    it('thiếu mã đơn → ném lỗi', async () => {
        const self = ctx();
        await assert.rejects(() => self.analyze(0), /Thiếu mã đơn/);
        await assert.rejects(() => self.analyze(null), /Thiếu mã đơn/);
    });

    it('mọi truy vấn phụ đều bám chủ hàng của đơn', async () => {
        const self = ctx();
        await self.analyze(846);
        assert.equal(self._calls.purchasing[0].owner, ORDER.owner);
        assert.equal(self._calls.availability[0].owner, ORDER.owner);
    });
});

describe('pu.order.risk · không đếm trùng hàng đang về', () => {
    it('loại chính đơn đang xem khỏi "hàng đang về"', async () => {
        const self = ctx();
        await self.analyze(846);
        assert.equal(self._calls.purchasing[0].exclude, 846,
            'không loại ra thì SL của đơn vừa nằm ở "đang về" vừa ở "SL đề xuất"');
    });

    it('cảnh báo cho người duyệt biết đã loại trừ, khi đơn đang ở trạng thái đang mua', async () => {
        for (const status of [20, 30, 40]) {
            const self = ctx({ order: Object.assign({}, ORDER, { status }) });
            const r = await self.analyze(846);
            assert.ok(r.warnings.some((w) => w.includes('đã loại trừ chính đơn này')), 'status ' + status);
        }
    });

    it('đơn mới (status 1) không hiện cảnh báo đó', async () => {
        const self = ctx();
        const r = await self.analyze(846);
        assert.ok(!r.warnings.some((w) => w.includes('đã loại trừ chính đơn này')));
    });
});

describe('pu.order.risk · ẩn giá khi thiếu quyền', () => {
    const withPrice = { last: [{ product: 11, date_prev: new Date(), qty_prev: 50, price_prev: 90 }] };

    it('có quyền pu_view_price → trả đủ cột tiền', async () => {
        const self = ctx(Object.assign({ can_view_price: true }, withPrice));
        const r = await self.analyze(846);
        assert.equal(r.can_view_price, true);
        assert.equal(r.lines[0].price_now, 100);          // 1000 * 10 / 100 ĐVCB
        assert.equal(r.lines[0].price_prev, 90);
        assert.ok(typeof r.lines[0].metrics.money === 'number');
        assert.ok(typeof r.summary.money === 'number');
    });

    it('thiếu quyền → payload không còn bất kỳ con số tiền nào', async () => {
        const self = ctx(Object.assign({ can_view_price: false }, withPrice));
        const r = await self.analyze(846);
        assert.equal(r.can_view_price, false);
        const l = r.lines[0];
        assert.equal('price_now' in l, false);
        assert.equal('price_prev' in l, false);
        assert.equal('money' in l.metrics, false);
        assert.equal('price_delta' in l.metrics, false);
        assert.equal('money' in r.summary, false);
    });

    it('thiếu quyền → lý do cảnh báo không rò rỉ % chênh giá', async () => {
        const self = ctx({
            can_view_price: false,
            last: [{ product: 11, date_prev: new Date(), qty_prev: 50, price_prev: 10 }],
        });
        const r = await self.analyze(846);
        assert.ok(!r.lines[0].reasons.some((x) => x.includes('Giá tăng')));
    });

    it('vẫn tính đủ số lượng/DOI cho user không xem được giá', async () => {
        const self = ctx({ can_view_price: false, stock: [{ product: 11, stock: 500, near_expiry: 0 }] });
        const r = await self.analyze(846);
        assert.equal(r.lines[0].stock, 500);
        assert.ok(typeof r.lines[0].metrics.avail === 'number');
    });
});

describe('pu.order.risk · gộp dòng theo SKU', () => {
    it('nhiều dòng cùng SP trên đơn gộp thành một dòng, giá bình quân gia quyền', async () => {
        const self = ctx({
            lines: [
                { id: 1, product: 11, qty_base: 100, quantity: 10, price: 1000 },  // 100k / 100 ĐVCB
                { id: 2, product: 11, qty_base: 100, quantity: 10, price: 2000 },  // 200k / 100 ĐVCB
            ],
        });
        const r = await self.analyze(846);
        assert.equal(r.lines.length, 1);
        assert.equal(r.lines[0].order_qty, 200);
        assert.equal(r.lines[0].price_now, 150);     // (10*1000 + 10*2000) / 200
    });

    it('bỏ qua dòng số lượng 0 (đơn bị tách)', async () => {
        const self = ctx({ lines: [{ id: 1, product: 11, qty_base: 0, quantity: 0, price: 1000 }] });
        const r = await self.analyze(846);
        assert.deepEqual(r.lines, []);
        assert.equal(r.summary.sku_count, 0);
    });
});

describe('pu.order.risk · lead time lấy từ ngày giao dự kiến', () => {
    it('đơn không có ngày giao dự kiến → lead 0 và cảnh báo', async () => {
        const self = ctx();
        const r = await self.analyze(846);
        assert.equal(r.lead.days, 0);
        assert.ok(r.warnings.some((w) => w.includes('chưa có ngày giao dự kiến')));
    });

    it('có ngày giao dự kiến trong tương lai → lead > 0, không cảnh báo', async () => {
        const future = new Date(Date.now() + 10 * 86400000);
        const self = ctx({ order: Object.assign({}, ORDER, { expected_delivery: future }) });
        const r = await self.analyze(846);
        assert.ok(r.lead.days > 0);
        assert.ok(!r.warnings.some((w) => w.includes('chưa có ngày giao dự kiến')));
    });
});
