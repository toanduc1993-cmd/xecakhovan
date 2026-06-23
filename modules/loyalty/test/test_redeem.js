const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const ledger = require('../lib/ledger');
const spend = require('../lib/spend');
const redeem = require('../lib/redeem');

// ─── Stubs for ledger / spend (shared module objects) ───
let _origAward, _origElig;
beforeEach(() => {
    _origAward = ledger.award_points;
    _origElig = spend.check_eligibility;
    // mặc định: eligible
    spend.check_eligibility = async () => ({ allowed: true, reason: null, policy_id: null });
});
afterEach(() => {
    ledger.award_points = _origAward;
    spend.check_eligibility = _origElig;
});

/**
 * Tạo một mock self (loyalty.redemption model) với db giả lập đầy đủ.
 * Trả về { self, calls } để assert.
 */
function makeSelf(opts = {}) {
    const o = Object.assign({
        owner: 1,
        item: { id: 11, owner: 1, product: 50, unit: 7, quantity: 2, point_cost: 100, point_type: 3, active: true },
        point_type: { id: 3, owner: 1, value_per_point: 1000 },
        member: { id: 999, owner: 1, customer: 5 },
        balance: 500,
        customer: { id: 5, name: 'KH Test', contact_number: '0909' },
        has_access: true,
        // order.write trả total_receivable tính từ lines + receivables (giống thật)
        order_total_override: null, // nếu set, ép total_receivable này (mô phỏng KM)
    }, opts);

    const calls = {
        order_write: [],
        set_status: [],
        order_remove: [],
        award: [],
        record: [],
        unlock: 0,
    };

    let _lastOrder = null;
    const saleOrderModel = {
        // base write trả về {id, meta} — không có total_receivable/code
        write: async (data) => {
            calls.order_write.push(data);
            const total_cost = data.lines.reduce((s, l) =>
                s + (l.price - (l.discount || 0)) * l.quantity * (1 + (l.vat || 0) / 100), 0);
            const recv = data.receivables.reduce((s, r) => s + r.amount, 0);
            const total_receivable = o.order_total_override != null
                ? o.order_total_override
                : Math.round((total_cost + recv) * 100) / 100;
            _lastOrder = { id: 7777, code: 'DH-REDEEM-1', total_receivable };
            return { id: 7777, meta: { row_count: 1 } };
        },
        findById: async (id) => _lastOrder,
        set_status: async (id, target) => { calls.set_status.push({ id, target }); },
        remove: async () => { calls.order_remove.push(true); return 1; },
    };

    const db = {
        app: { logger: { warn() {}, info() {}, error() {} } },
        lock: async () => ({ unlock: async () => { calls.unlock++; } }),
        getModel: (name) => {
            switch (name) {
                case 'wh.storer.user': return { has_access: async () => o.has_access };
                case 'loyalty.reward.item': return { first: async () => o.item };
                case 'loyalty.point.type': return { findById: async () => o.point_type };
                case 'loyalty.member': return { ensure: async () => o.member, first: async () => o.member };
                case 'loyalty.point.transaction': return { available_balance: async () => o.balance };
                case 'sale.order': return saleOrderModel;
                case 'wh.customer': return { findById: async () => o.customer };
                case 'product': return { findById: async () => ({ id: 50, default_uom: 7 }) };
                case 'res.setting': return { readStr: async () => '' };
                case 'sale.price': return {
                    first: async () => null,
                    is_available: async () => true,
                    for_owner: async () => [{ id: 9, opt_exclusive: 1, opt_change_price: 0 }],
                };
                case 'loyalty.redemption': return {
                    _write: async (d) => { calls.record.push(d); return Object.assign({ id: 555 }, d); },
                };
                default: return {};
            }
        },
    };

    const self = {
        db,
        user: { username: 'tester' },
        context: { user: { username: 'tester' } },
    };
    return { self, calls, o };
}

describe('[Redemption redeem] happy path', () => {
    it('should deduct point_cost, create zero-total approved order, record done', async () => {
        ledger.award_points = async (db, args) => {
            return { id: 4242, points: args.points };
        };
        const { self, calls } = makeSelf();
        const captured = [];
        ledger.award_points = async (db, args) => { captured.push(args); return { id: 4242 }; };

        const res = await redeem.redeem(self, { owner: 1, customer: 5, reward_item: 11 });

        // gift_value = 100 * 1000 = 100000
        assert.equal(res.gift_value, 100000);
        assert.equal(res.point_cost, 100);
        assert.equal(res.sale_order_id, 7777);
        assert.equal(res.point_tx_id, 4242);

        // order line: price * qty == gift_value
        const order = calls.order_write[0];
        assert.equal(order.lines[0].quantity, 2);
        assert.equal(order.lines[0].issue_code, 0);
        assert.equal(order.lines[0].price * order.lines[0].quantity, 100000);
        // chi khác LYTDQ001 = -gift_value
        assert.equal(order.receivables[0].category, 'LYTDQ001');
        assert.equal(order.receivables[0].amount, -100000);

        // approve sequence: CONFIRMED(20) then APPROVED(30)
        assert.deepEqual(calls.set_status.map(s => s.target), [20, 30]);

        // ledger deduct
        assert.equal(captured[0].points, -100);
        assert.equal(captured[0].reason, 'redeem');
        assert.equal(captured[0].sale_order, 7777);

        // redemption record done
        assert.equal(calls.record[0].status, 'done');
        assert.equal(calls.record[0].point_tx, 4242);
        assert.equal(calls.record[0].point_cost, 100);
        assert.equal(calls.record[0].gift_value, 100000);
        assert.equal(calls.unlock, 1);
    });

    it('should multiply points/quantity/value by times', async () => {
        const { self, calls } = makeSelf();
        const captured = [];
        ledger.award_points = async (db, args) => { captured.push(args); return { id: 4242 }; };

        const res = await redeem.redeem(self, { owner: 1, customer: 5, reward_item: 11, times: 2 });

        // 100 điểm/2 hộp × 2 = 200 điểm / 4 hộp
        assert.equal(res.point_cost, 200);
        assert.equal(res.quantity, 4);
        assert.equal(res.gift_value, 200000);
        assert.equal(captured[0].points, -200);

        const order = calls.order_write[0];
        assert.equal(order.lines[0].quantity, 4);
        assert.equal(order.lines[0].price * order.lines[0].quantity, 200000);
        assert.equal(order.receivables[0].amount, -200000);
        // tổng vẫn = 0
        assert.deepEqual(calls.set_status.map(s => s.target), [20, 30]);
    });

    it('should reject when times pushes cost above balance', async () => {
        const { self, calls } = makeSelf({ balance: 150 }); // đủ cho 1 lần (100) nhưng không đủ 2 lần (200)
        let awarded = false;
        ledger.award_points = async () => { awarded = true; return { id: 1 }; };
        await assert.rejects(
            () => redeem.redeem(self, { owner: 1, customer: 5, reward_item: 11, times: 2 }),
            /Số dư điểm không đủ/);
        assert.equal(calls.order_write.length, 0);
        assert.equal(awarded, false);
    });
});

describe('[Redemption redeem] rejects', () => {
    it('should reject and NOT create order when balance insufficient', async () => {
        const { self, calls } = makeSelf({ balance: 50 });
        let awarded = false;
        ledger.award_points = async () => { awarded = true; return { id: 1 }; };

        await assert.rejects(
            () => redeem.redeem(self, { owner: 1, customer: 5, reward_item: 11 }),
            /Số dư điểm không đủ/);
        assert.equal(calls.order_write.length, 0);
        assert.equal(awarded, false);
    });

    it('should reject when point_type missing value_per_point', async () => {
        const { self, calls } = makeSelf({ point_type: { id: 3, owner: 1, value_per_point: 0 } });
        await assert.rejects(
            () => redeem.redeem(self, { owner: 1, customer: 5, reward_item: 11 }),
            /giá trị quy đổi/);
        assert.equal(calls.order_write.length, 0);
    });

    it('should reject when not eligible (policy)', async () => {
        spend.check_eligibility = async () => ({ allowed: false, reason: 'Vượt giới hạn', policy_id: 1 });
        const { self, calls } = makeSelf();
        await assert.rejects(
            () => redeem.redeem(self, { owner: 1, customer: 5, reward_item: 11 }),
            /Vượt giới hạn/);
        assert.equal(calls.order_write.length, 0);
    });

    it('should cancel order and record failed when deduction fails', async () => {
        const { self, calls } = makeSelf();
        ledger.award_points = async () => { throw new Error('Số dư điểm không đủ'); };
        await assert.rejects(
            () => redeem.redeem(self, { owner: 1, customer: 5, reward_item: 11 }),
            /Số dư điểm không đủ/);
        // đã tạo & duyệt đơn rồi mới cancel
        assert.equal(calls.order_write.length, 1);
        assert.equal(calls.set_status.pop().target, 90); // CANCELED cuối cùng
        assert.equal(calls.record[0].status, 'failed');
    });

    it('should cancel order when total != 0 (guard)', async () => {
        const { self, calls } = makeSelf({ order_total_override: 5000 });
        let awarded = false;
        ledger.award_points = async () => { awarded = true; return { id: 1 }; };
        await assert.rejects(
            () => redeem.redeem(self, { owner: 1, customer: 5, reward_item: 11 }),
            /tổng đơn về 0/);
        // không trừ điểm; đơn bị hủy (không duyệt 20/30 vì guard chặn trước)
        assert.equal(awarded, false);
        assert.equal(calls.set_status.pop().target, 90);
        assert.ok(!calls.set_status.some(s => s.target === 30));
        assert.equal(calls.record[0].status, 'failed');
    });

    it('should reject when no owner access', async () => {
        const { self, calls } = makeSelf({ has_access: false });
        await assert.rejects(
            () => redeem.redeem(self, { owner: 1, customer: 5, reward_item: 11 }),
            /Không có quyền/);
        assert.equal(calls.order_write.length, 0);
    });
});
