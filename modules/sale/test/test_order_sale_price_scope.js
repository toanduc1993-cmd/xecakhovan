const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const SaleOrder = require('../models/sale.order');
const SalePrice = require('../models/sale.price');

/* BUG PROD (App Member): tạo đơn ném "Cannot find sale.price with id 93" — trong khi bảng
 * giá 93 CÓ THẬT và là bảng giá khu vực × nhóm đã dùng để hiển thị catalog/preview.
 *
 * Cơ chế: sale.price.search lọc theo chủ hàng của user (wh.storer.user theo party_id) trừ khi
 * user có ALL_STORER. Member KHÔNG phải storer-user → bảng giá gán riêng chủ hàng bị lọc sạch →
 * findById thấy 0 dòng → "Cannot find". bt.member.order chạy với context admin ĐÚNG là để qua
 * scope này, nhưng sale.order._do_write lại lấy model sale.price KHÔNG truyền context → rơi về
 * user của request (member) → mất quyền admin vừa dựng.
 *
 * Sửa: _do_write truyền this.context khi lấy sale.price / sale.price.item. */

const ADMIN_CTX = { user: { id: 10, username: 'member10', admin: true } };
const SENTINEL = new Error('STOP_AFTER_SALE_PRICE_LOOKUP');

describe('sale.order._do_write · KHÔNG đánh rơi context khi tra bảng giá', () => {
    function run(context) {
        const asked = {};
        const stub = (name) => ({
            // Dừng ngay sau lần tra bảng giá — đủ để kiểm tra context đã truyền đúng chưa.
            findById: async () => { if (name === 'sale.price') throw SENTINEL; return {}; },
            first: async () => null,
            search: async () => [],
        });
        const self = {
            db: { getModel: (n, ctx) => { asked[n] = { ctx }; return stub(n); } },
            context,
        };
        return { asked, call: () => SaleOrder.prototype._do_write.call(self, { sale_price: 93, lines: [] }) };
    }

    it('🔺 BUG GỐC: lấy sale.price PHẢI kèm context của caller (admin của App Member)', async () => {
        const { asked, call } = run(ADMIN_CTX);
        await assert.rejects(call, /STOP_AFTER_SALE_PRICE_LOOKUP/);
        // Trước khi sửa: getModel('sale.price') không tham số → ctx undefined → mất quyền admin.
        assert.equal(asked['sale.price'].ctx, ADMIN_CTX);
        assert.equal(asked['sale.price.item'].ctx, ADMIN_CTX);
    });

    it('caller không có context (job/CLI) → vẫn lấy model như cũ, không vỡ', async () => {
        const { asked, call } = run(undefined);
        await assert.rejects(call, /STOP_AFTER_SALE_PRICE_LOOKUP/);
        assert.equal(asked['sale.price'].ctx, undefined);
    });
});

describe('sale.price.search · vì sao context quan trọng — scope theo chủ hàng', () => {
    function makePrice(user) {
        const db = {
            pool: {},
            app: {
                logger: { info() {}, debug() {}, warn() {}, error() {} },
                auth: { user_can: (u, _a) => u && u.admin === true }, // chỉ admin có ALL_STORER
            },
            getModel: (n) => {
                if (n === 'wh.storer.user') return { search: async () => [] }; // member: 0 chủ hàng
                throw new Error('test mock thiếu model ' + n);
            },
        };
        const m = new SalePrice(db);
        m.context = { user };
        const captured = {};
        m._search = async (domains, opts) => { captured.domains = domains; captured.opts = opts; return []; };
        m._captured = captured;
        return m;
    }

    it('user THƯỜNG (member, 0 chủ hàng) → search bị ép join + lọc chủ hàng → bảng giá riêng biến mất', async () => {
        const m = makePrice({ id: 10, party_id: 99 });
        await m.search([['id', '=', 93]]);
        const joins = m._captured.opts.joins.map((j) => j.to);
        assert.ok(joins.includes('sale.price.storer'));
        // Không chủ hàng nào → chỉ còn khớp bảng giá dùng CHUNG (storer NULL).
        assert.deepEqual(m._captured.domains[1], ['_t1.storer', '=', 'NULL']);
        assert.deepEqual(m._captured.domains[2], ['_t1.storer', 'IN', []]);
    });

    it('context ADMIN (App Member dựng sẵn) → KHÔNG lọc chủ hàng → tìm được bảng giá 93', async () => {
        const m = makePrice({ id: 10, admin: true });
        await m.search([['id', '=', 93]]);
        assert.deepEqual(m._captured.domains, [['id', '=', 93]]); // domain nguyên vẹn
        assert.equal(m._captured.opts.joins, undefined);          // không join chủ hàng
    });
});
