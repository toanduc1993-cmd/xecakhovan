const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const ledger = require('../lib/ledger');
const spend = require('../lib/spend');
const op = require('../lib/order_payment');

let _origAward, _origElig;
beforeEach(() => {
    _origAward = ledger.award_points;
    _origElig = spend.check_eligibility;
    spend.check_eligibility = async () => ({ allowed: true, reason: null, policy_id: null });
});
afterEach(() => {
    ledger.award_points = _origAward;
    spend.check_eligibility = _origElig;
});

function makeDb(o = {}) {
    o = Object.assign({
        order: {
            id: 7, owner: 1, customer: 5, status: 20, received: 0,
            total_cost: 100000, discount: 0, total_receivable: 100000,
            payment_method: 2, cod_amount: 0,
        },
        pt: { id: 3, owner: 1, name: 'Điểm', value_per_point: 1000 },
        member: { id: 99, owner: 1, customer: 5 },
        balance: 500,
        statuses: '20,30',
        has_access: true,
        receivables: [],
        reds: [],
    }, o);

    let ridSeq = 100, redSeq = 500;
    const captured = {
        order_write: [], receivable_write: [], receivable_remove: [],
        redemption_write: [], redemption_update: [], unlock: 0,
    };

    const client = {
        query: async () => {},
        emit: () => {},
        release: () => {},
    };

    const db = {
        app: { logger: { info() {}, warn() {}, error() {} } },
        pool: { connect: async () => client },
        lock: async () => ({ unlock: async () => { captured.unlock++; } }),
        getModel: (name) => {
            switch (name) {
                case 'sale.order': return {
                    findById: async () => (o.order ? Object.assign({}, o.order) : null),
                    _write: async (d) => { captured.order_write.push(d); Object.assign(o.order, d); return { id: d.id }; },
                };
                case 'res.setting': return {
                    readStr: async (id) => (id === 'loyalty.order_payment.statuses' ? o.statuses : ''),
                };
                case 'loyalty.point.type': return { findById: async () => o.pt };
                case 'loyalty.member': return {
                    ensure: async () => o.member, first: async () => o.member,
                };
                case 'loyalty.point.transaction': return { available_balance: async () => o.balance };
                case 'sale.receivable': return {
                    _write: async (d) => {
                        captured.receivable_write.push(d);
                        const row = Object.assign({ id: ++ridSeq }, d);
                        o.receivables.push(row);
                        return { id: row.id };
                    },
                    _search: async () => o.receivables.slice(),
                    first: async (dom) => {
                        const id = (dom.find(x => x[0] === 'id') || [])[2];
                        return o.receivables.find(r => r.id == id) || null;
                    },
                    remove: async (dom) => {
                        const id = (dom.find(x => x[0] === 'id') || [])[2];
                        o.receivables = o.receivables.filter(r => r.id != id);
                        captured.receivable_remove.push(id);
                        return 1;
                    },
                };
                case 'loyalty.redemption': return {
                    _write: async (d) => {
                        if (d.id) {
                            captured.redemption_update.push(d);
                            const r = o.reds.find(x => x.id == d.id);
                            if (r) Object.assign(r, d);
                            return { id: d.id };
                        }
                        captured.redemption_write.push(d);
                        const row = Object.assign({ id: ++redSeq }, d);
                        o.reds.push(row);
                        return { id: row.id };
                    },
                    _search: async (dom) => {
                        let rows = o.reds.slice();
                        const st = (dom.find(x => x[0] === 'status') || [])[2];
                        if (st) rows = rows.filter(r => r.status === st);
                        const mode = (dom.find(x => x[0] === 'mode') || [])[2];
                        if (mode) rows = rows.filter(r => r.mode === mode);
                        return rows;
                    },
                    findById: async (id) => o.reds.find(r => r.id == id) || null,
                };
                case 'wh.storer.user': return { has_access: async () => o.has_access };
                default: return {};
            }
        },
    };
    return { db, captured, o };
}

const ACTOR = { kind: 'staff', label: 'tester' };

describe('[OrderPayment apply] happy path', () => {
    it('should deduct points, write LYTTT001 receivable, update total, record redemption', async () => {
        const { db, captured, o } = makeDb();
        const award = [];
        ledger.award_points = async (d, a) => { award.push(a); return { id: 8001 }; };

        const res = await op.apply(db, {
            owner: 1, customer: 5, order_id: 7, point_type: 3, points: 50, actor: ACTOR,
        });

        // money = 50 * 1000 = 50000
        assert.equal(res.money, 50000);
        assert.equal(res.points, 50);
        // receivable
        assert.equal(captured.receivable_write[0].category, 'LYTTT001');
        assert.equal(captured.receivable_write[0].amount, -50000);
        // total recompute: 100000 + (-50000) - 0 = 50000
        const ow = captured.order_write.find(w => w.total_receivable !== undefined);
        assert.equal(ow.total_receivable, 50000);
        assert.equal(res.new_total, 50000);
        // ledger deduct
        assert.equal(award[0].points, -50);
        assert.equal(award[0].reason, 'order_payment');
        assert.equal(award[0].sale_order, 7);
        // redemption
        const red = captured.redemption_write[0];
        assert.equal(red.mode, 'order_payment');
        assert.equal(red.status, 'done');
        assert.equal(red.point_cost, 50);
        assert.equal(red.gift_value, 50000);
        assert.equal(red.point_tx, 8001);
        assert.ok(red.meta.receivable_id);
        assert.equal(captured.unlock, 1);
    });

    it('should reduce cod_amount for COD orders', async () => {
        const { db, captured } = makeDb({
            order: { id: 7, owner: 1, customer: 5, status: 30, received: 0,
                total_cost: 100000, discount: 0, total_receivable: 100000,
                payment_method: 1, cod_amount: 100000 },
        });
        ledger.award_points = async () => ({ id: 1 });
        await op.apply(db, { owner: 1, customer: 5, order_id: 7, point_type: 3, points: 50, actor: ACTOR });
        const ow = captured.order_write.find(w => w.cod_amount !== undefined);
        assert.equal(ow.cod_amount, 50000);
    });
});

describe('[OrderPayment apply] gates & rejects', () => {
    async function rejects(o, re) {
        const { db, captured } = makeDb(o);
        let awarded = false;
        ledger.award_points = async () => { awarded = true; return { id: 1 }; };
        await assert.rejects(() => op.apply(db, {
            owner: 1, customer: 5, order_id: 7, point_type: 3, points: 50, actor: ACTOR,
        }), re);
        assert.equal(captured.receivable_write.length, 0);
        assert.equal(awarded, false);
    }

    it('rejects when status not in allowed set', () => rejects({ order: Object.assign(base(), { status: 50 }) }, /trạng thái/));
    it('rejects when order already paid', () => rejects({ order: Object.assign(base(), { received: 1000 }) }, /thanh toán/));
    it('rejects when money exceeds total', () => rejects({ order: Object.assign(base(), { total_receivable: 10000 }) }, /vượt quá tổng đơn/));
    it('rejects when point_type has no value_per_point', () => rejects({ pt: { id: 3, owner: 1, name: 'X', value_per_point: 0 } }, /giá trị quy đổi/));
    it('rejects when balance insufficient', () => rejects({ balance: 10 }, /Số dư điểm không đủ/));

    it('rejects when policy fails (no deduct, no receivable)', async () => {
        spend.check_eligibility = async () => ({ allowed: false, reason: 'Vượt giới hạn', policy_id: 1 });
        await rejects({}, /Vượt giới hạn/);
    });

    function base() {
        return { id: 7, owner: 1, customer: 5, status: 20, received: 0,
            total_cost: 100000, discount: 0, total_receivable: 100000, payment_method: 2, cod_amount: 0 };
    }
});

describe('[OrderPayment apply_staff] tenant isolation', () => {
    it('rejects when staff lacks owner access', async () => {
        const { db, captured } = makeDb({ has_access: false });
        const self = { db, user: { username: 'x' }, context: { user: { username: 'x' } } };
        await assert.rejects(() => op.apply_staff(self, { order_id: 7, point_type: 3, points: 50 }),
            /Không có quyền/);
        assert.equal(captured.receivable_write.length, 0);
    });
});

describe('[OrderPayment reconcile] auto-refund', () => {
    function withRed(extra) {
        return makeDb({
            reds: [{ id: 700, owner: 1, customer: 5, point_type: 3, mode: 'order_payment',
                status: 'done', point_cost: 50, gift_value: 50000, sale_order: 7,
                meta: { receivable_id: 111 } }],
            receivables: [{ id: 111, order_id: 7, category: 'LYTTT001', amount: -50000 }],
            ...extra,
        });
    }

    it('refunds when order canceled', async () => {
        const ctx = withRed({ order: { id: 7, owner: 1, customer: 5, status: 90, received: 0,
            total_cost: 100000, discount: 0, total_receivable: 50000, payment_method: 2, cod_amount: 0 } });
        const award = [];
        ledger.award_points = async (d, a) => { award.push(a); return { id: 1 }; };
        await op.reconcile_order(ctx.db, 7);
        assert.equal(award[0].points, 50);
        assert.equal(award[0].reason, 'order_payment_refund');
        assert.equal(ctx.o.reds[0].status, 'refunded');
    });

    it('refunds when LYTTT001 line removed', async () => {
        const ctx = withRed({ receivables: [] }); // line gone
        const award = [];
        ledger.award_points = async (d, a) => { award.push(a); return { id: 1 }; };
        await op.reconcile_order(ctx.db, 7);
        assert.equal(award.length, 1);
        assert.equal(ctx.o.reds[0].status, 'refunded');
    });

    it('is no-op when line still matches', async () => {
        const ctx = withRed();
        const award = [];
        ledger.award_points = async (d, a) => { award.push(a); return { id: 1 }; };
        await op.reconcile_order(ctx.db, 7);
        assert.equal(award.length, 0);
        assert.equal(ctx.o.reds[0].status, 'done');
    });

    it('is idempotent (second reconcile does not double-refund)', async () => {
        const ctx = withRed({ receivables: [] });
        let count = 0;
        ledger.award_points = async () => { count++; return { id: 1 }; };
        await op.reconcile_order(ctx.db, 7);
        await op.reconcile_order(ctx.db, 7);
        assert.equal(count, 1);
    });
});
