const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const ledger = require('../lib/ledger');
const spend = require('../lib/spend');
const redeem = require('../lib/redeem');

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

function _val(domains, field, op) {
    const d = (domains || []).find(x => Array.isArray(x) && x[0] === field && (!op || x[1] === op));
    return d ? d[2] : undefined;
}

/**
 * mock self. opts:
 *  - rewards: { id -> {id, owner, product, unit, quantity, point_cost, point_type, active} }
 *  - comboLines: { reward_id -> [{product, unit, quantity}] }  (rỗng/absent → fallback legacy)
 *  - point_type, member, balance, customer, has_access, order_total_override
 */
function makeSelf(opts = {}) {
    const o = Object.assign({
        owner: 1,
        rewards: { 11: { id: 11, owner: 1, product: 50, unit: 7, quantity: 2, point_cost: 100, point_type: 3, active: true } },
        comboLines: {},
        // giá SP lấy như đơn hàng: bảng giá (priceItems) ưu tiên, fallback list_price.
        products: { 50: { id: 50, default_uom: 7, list_price: 50000 }, 60: { id: 60, default_uom: 7, list_price: 25000 } },
        priceItems: {}, // product_id -> giá bảng giá (nếu có)
        point_type: { id: 3, owner: 1, value_per_point: 1000 },
        member: { id: 999, owner: 1, customer: 5 },
        balance: 1000000,
        customer: { id: 5, name: 'KH Test', contact_number: '0909' },
        has_access: true,
        order_total_override: null,
    }, opts);

    const calls = { order_write: [], set_status: [], order_remove: [], record: [], award: [], unlock: 0 };

    let _lastOrder = null;
    const saleOrderModel = {
        write: async (data) => {
            calls.order_write.push(data);
            // giống sale.order _calc_cost: round từng dòng
            const total_cost = data.lines.reduce((s, l) =>
                s + Math.round((l.price - (l.discount || 0)) * l.quantity * (1 + (l.vat || 0) / 100) * 100) / 100, 0);
            const recv = data.receivables.reduce((s, r) => s + r.amount, 0);
            const total_receivable = o.order_total_override != null
                ? o.order_total_override
                : Math.round((total_cost + recv) * 100) / 100;
            _lastOrder = { id: 7777, code: 'DH-REDEEM-1', total_receivable };
            return { id: 7777, meta: { row_count: 1 } };
        },
        findById: async () => _lastOrder,
        set_status: async (id, target) => { calls.set_status.push({ id, target }); },
        remove: async () => { calls.order_remove.push(true); return 1; },
    };

    const db = {
        app: { logger: { warn() {}, info() {}, error() {} } },
        lock: async () => ({ unlock: async () => { calls.unlock++; } }),
        getModel: (name) => {
            switch (name) {
                case 'wh.storer.user': return { has_access: async () => o.has_access };
                case 'loyalty.reward.item': return {
                    first: async (domains) => o.rewards[_val(domains, 'id', '=')] || null,
                    is_effective: (item, now = new Date()) => {
                        const t = now instanceof Date ? now.getTime() : new Date(now).getTime();
                        if (item.valid_from && new Date(item.valid_from).getTime() > t) return false;
                        if (item.valid_to && new Date(item.valid_to).getTime() < t) return false;
                        return true;
                    },
                };
                case 'loyalty.reward.item.product': return {
                    search: async (domains) => {
                        const eq = _val(domains, 'reward_item', '=');
                        if (eq != null) return (o.comboLines[eq] || []).map((l, i) => Object.assign({ id: eq * 100 + i }, l));
                        const inn = _val(domains, 'reward_item', 'IN');
                        if (Array.isArray(inn)) {
                            const out = [];
                            inn.forEach(rid => (o.comboLines[rid] || []).forEach((l, i) =>
                                out.push(Object.assign({ id: rid * 100 + i, reward_item: rid }, l))));
                            return out;
                        }
                        return [];
                    },
                };
                case 'loyalty.point.type': return { findById: async () => o.point_type };
                case 'loyalty.member': return { ensure: async () => o.member, first: async () => o.member };
                case 'loyalty.point.transaction': return { available_balance: async () => o.balance };
                case 'sale.order': return saleOrderModel;
                case 'wh.customer': return { findById: async () => o.customer };
                case 'product': return {
                    findById: async (id) => o.products[id] || { id, default_uom: 7, list_price: 0 },
                    check_unit: async () => ({ unit_factor: 1, unit_rate: 1 }),
                };
                case 'sale.price.item': return {
                    first: async (domains) => {
                        const pid = _val(domains, 'product', '=');
                        return o.priceItems[pid] != null ? { product: pid, price: o.priceItems[pid] } : null;
                    },
                };
                case 'res.setting': return { readStr: async () => '' };
                case 'sale.price': return {
                    first: async () => null,
                    is_available: async () => true,
                    for_owner: async () => [{ id: 9, opt_exclusive: 1, opt_change_price: 0 }],
                    resolve_tier_price: async (item_row) => ({ price: parseFloat(item_row && item_row.price) || 0, tier_id: null, breakdown: null }),
                };
                case 'loyalty.redemption': return {
                    _write: async (d) => { calls.record.push(d); return Object.assign({ id: 555 + calls.record.length }, d); },
                };
                default: return {};
            }
        },
    };
    const self = { db, user: { username: 'tester' }, context: { user: { username: 'tester' } } };
    return { self, calls, o };
}

function captureAward() {
    const captured = [];
    ledger.award_points = async (db, args) => { captured.push(args); return { id: 4242 }; };
    return captured;
}

describe('[Redeem] quà 1 sản phẩm (legacy)', () => {
    it('tạo đơn 1 dòng tổng=0, trừ đúng điểm, ghi redemption', async () => {
        const { self, calls } = makeSelf();
        const award = captureAward();
        const res = await redeem.redeem(self, { owner: 1, customer: 5, reward_item: 11 });

        assert.equal(res.total_point_cost, 100);
        assert.equal(res.total_gift_value, 100000);
        assert.equal(res.count, 1);
        assert.equal(res.sale_order_id, 7777);

        const order = calls.order_write[0];
        assert.equal(order.lines.length, 1);
        assert.equal(order.lines[0].quantity, 2);
        assert.equal(order.receivables[0].category, 'LYTDQ001');
        assert.equal(order.receivables[0].amount, -100000);
        assert.deepEqual(calls.set_status.map(s => s.target), [20, 30]);
        assert.equal(award[0].points, -100);
        assert.equal(award[0].reason, 'redeem');
        assert.equal(calls.record.length, 1);
        assert.equal(calls.record[0].status, 'done');
        assert.equal(calls.record[0].product, 50); // 1 SP → product set
        assert.equal(calls.unlock, 1);
    });

    it('nhân theo times', async () => {
        const { self, calls } = makeSelf();
        const award = captureAward();
        const res = await redeem.redeem(self, { owner: 1, customer: 5, reward_item: 11, times: 2 });
        assert.equal(res.total_point_cost, 200);
        assert.equal(res.total_gift_value, 200000);
        assert.equal(calls.order_write[0].lines[0].quantity, 4);
        assert.equal(award[0].points, -200);
    });

    it('giá lấy từ BẢNG GIÁ khi có (ưu tiên hơn list_price)', async () => {
        const { self, calls } = makeSelf({ priceItems: { 50: 40000 } }); // bảng giá 40k < list_price 50k
        captureAward();
        const res = await redeem.redeem(self, { owner: 1, customer: 5, reward_item: 11 });
        // price 40000 (bảng giá) × qty 2 = 80000
        assert.equal(calls.order_write[0].lines[0].price, 40000);
        assert.equal(res.total_gift_value, 80000);
        assert.equal(calls.order_write[0].receivables[0].amount, -80000);
    });
});

describe('[Redeem] combo nhiều sản phẩm', () => {
    it('tạo đơn N dòng, tổng=0, redemption product=null + meta.products', async () => {
        const { self, calls } = makeSelf({
            rewards: { 11: { id: 11, owner: 1, product: null, quantity: null, point_cost: 100, point_type: 3, active: true } },
            comboLines: { 11: [{ product: 50, unit: 7, quantity: 1 }, { product: 60, unit: 7, quantity: 2 }] },
        });
        captureAward();
        const res = await redeem.redeem(self, { owner: 1, customer: 5, reward_item: 11 });

        const order = calls.order_write[0];
        assert.equal(order.lines.length, 2);
        assert.deepEqual(order.lines.map(l => l.product), [50, 60]);
        assert.deepEqual(order.lines.map(l => l.quantity), [1, 2]);
        // tổng = 0
        const lineCost = order.lines.reduce((s, l) => s + Math.round(l.price * l.quantity * 100) / 100, 0);
        assert.equal(order.receivables[0].amount, -Math.round(lineCost * 100) / 100);
        // redemption: 1 dòng, product null (combo), meta.products 2 phần tử
        assert.equal(calls.record.length, 1);
        assert.equal(calls.record[0].product, null);
        assert.equal(calls.record[0].meta.products.length, 2);
        assert.equal(res.total_point_cost, 100);
    });

    it('combo × times: số lượng nhân đúng', async () => {
        const { self, calls } = makeSelf({
            rewards: { 11: { id: 11, owner: 1, product: null, point_cost: 100, point_type: 3, active: true } },
            comboLines: { 11: [{ product: 50, unit: 7, quantity: 1 }, { product: 60, unit: 7, quantity: 2 }] },
        });
        captureAward();
        await redeem.redeem(self, { owner: 1, customer: 5, reward_item: 11, times: 3 });
        const order = calls.order_write[0];
        assert.deepEqual(order.lines.map(l => l.quantity), [3, 6]);
    });
});

describe('[Redeem] đổi nhiều quà 1 lần (batch)', () => {
    it('1 đơn gồm tất cả dòng, trừ tổng điểm 1 lần, mỗi quà 1 redemption', async () => {
        const { self, calls } = makeSelf({
            rewards: {
                11: { id: 11, owner: 1, product: 50, unit: 7, quantity: 1, point_cost: 100, point_type: 3, active: true },
                12: { id: 12, owner: 1, product: 60, unit: 7, quantity: 2, point_cost: 150, point_type: 3, active: true },
            },
        });
        const award = captureAward();
        const res = await redeem.redeem(self, {
            owner: 1, customer: 5,
            items: [{ reward_item: 11, times: 1 }, { reward_item: 12, times: 2 }],
        });

        // tổng điểm = 100 + 150*2 = 400, 1 lần trừ
        assert.equal(res.total_point_cost, 400);
        assert.equal(res.count, 2);
        assert.equal(award.length, 1);
        assert.equal(award[0].points, -400);
        // 1 đơn, 2 dòng (mỗi quà 1 SP)
        assert.equal(calls.order_write.length, 1);
        assert.equal(calls.order_write[0].lines.length, 2);
        // 2 redemption row
        assert.equal(calls.record.length, 2);
        assert.equal(res.redemption_ids.length, 2);
    });

    it('chặn khi chọn quà khác loại điểm', async () => {
        const { self, calls } = makeSelf({
            rewards: {
                11: { id: 11, owner: 1, product: 50, unit: 7, quantity: 1, point_cost: 100, point_type: 3, active: true },
                12: { id: 12, owner: 1, product: 60, unit: 7, quantity: 1, point_cost: 100, point_type: 4, active: true },
            },
        });
        captureAward();
        await assert.rejects(() => redeem.redeem(self, {
            owner: 1, customer: 5, items: [{ reward_item: 11 }, { reward_item: 12 }],
        }), /cùng loại điểm/);
        assert.equal(calls.order_write.length, 0);
    });

    it('chặn khi số dư < tổng điểm (không tạo đơn)', async () => {
        const { self, calls } = makeSelf({
            balance: 150,
            rewards: {
                11: { id: 11, owner: 1, product: 50, unit: 7, quantity: 1, point_cost: 100, point_type: 3, active: true },
                12: { id: 12, owner: 1, product: 60, unit: 7, quantity: 1, point_cost: 100, point_type: 3, active: true },
            },
        });
        let awarded = false;
        ledger.award_points = async () => { awarded = true; return { id: 1 }; };
        await assert.rejects(() => redeem.redeem(self, {
            owner: 1, customer: 5, items: [{ reward_item: 11 }, { reward_item: 12 }],
        }), /Số dư điểm không đủ/);
        assert.equal(calls.order_write.length, 0);
        assert.equal(awarded, false);
    });
});

describe('[Redeem] rejects & compensation', () => {
    it('vpp=0 vẫn đổi được — giá lấy từ bảng giá/sản phẩm, không phụ thuộc VNĐ/điểm', async () => {
        const { self, calls } = makeSelf({ point_type: { id: 3, owner: 1, value_per_point: 0 } });
        captureAward();
        const res = await redeem.redeem(self, { owner: 1, customer: 5, reward_item: 11 });
        assert.equal(res.total_gift_value, 100000); // 50000 (list_price) × 2
        assert.equal(calls.order_write.length, 1);
    });

    it('eligibility fail → reject (không trừ)', async () => {
        spend.check_eligibility = async () => ({ allowed: false, reason: 'Vượt giới hạn', policy_id: 1 });
        const { self, calls } = makeSelf();
        let awarded = false;
        ledger.award_points = async () => { awarded = true; return { id: 1 }; };
        await assert.rejects(() => redeem.redeem(self, { owner: 1, customer: 5, reward_item: 11 }), /Vượt giới hạn/);
        assert.equal(calls.order_write.length, 0);
        assert.equal(awarded, false);
    });

    it('guard tổng≠0 → hủy đơn + throw', async () => {
        const { self, calls } = makeSelf({ order_total_override: 5000 });
        let awarded = false;
        ledger.award_points = async () => { awarded = true; return { id: 1 }; };
        await assert.rejects(() => redeem.redeem(self, { owner: 1, customer: 5, reward_item: 11 }), /tổng đơn về 0/);
        assert.equal(awarded, false);
        assert.equal(calls.set_status.pop().target, 90);
    });

    it('lỗi ghi redemption sau khi trừ → hoàn điểm + hủy đơn', async () => {
        const { self, calls, o } = makeSelf();
        const award = [];
        ledger.award_points = async (db, a) => { award.push(a); return { id: 4242 }; };
        // ép _record (loyalty.redemption._write) ném lỗi
        const origGet = self.db.getModel;
        self.db.getModel = (name, ctx) => {
            if (name === 'loyalty.redemption') return { _write: async () => { throw new Error('redemption insert failed'); } };
            return origGet(name, ctx);
        };
        await assert.rejects(() => redeem.redeem(self, { owner: 1, customer: 5, reward_item: 11 }), /redemption insert failed/);
        // đã trừ (-100) rồi hoàn (+100)
        assert.equal(award[0].points, -100);
        assert.ok(award.some(a => a.points === 100 && a.reason === 'manual_adjust'));
        // đơn bị hủy
        assert.equal(calls.set_status.pop().target, 90);
    });

    it('không có quyền chủ hàng → reject', async () => {
        const { self, calls } = makeSelf({ has_access: false });
        await assert.rejects(() => redeem.redeem(self, { owner: 1, customer: 5, reward_item: 11 }), /Không có quyền/);
        assert.equal(calls.order_write.length, 0);
    });

    it('should reject bảng quà đã hết hiệu lực (valid_to quá khứ)', async () => {
        const { self, calls } = makeSelf({
            rewards: { 11: { id: 11, name: 'Quà hết hạn', owner: 1, product: 50, unit: 7, quantity: 2,
                point_cost: 100, point_type: 3, active: true, valid_to: '2020-01-01T00:00:00Z' } },
        });
        let awarded = false;
        ledger.award_points = async () => { awarded = true; return { id: 1 }; };
        await assert.rejects(() => redeem.redeem(self, { owner: 1, customer: 5, reward_item: 11 }), /ngoài thời gian áp dụng/);
        assert.equal(calls.order_write.length, 0);
        assert.equal(awarded, false);
    });

    it('should reject bảng quà chưa tới hiệu lực (valid_from tương lai)', async () => {
        const { self, calls } = makeSelf({
            rewards: { 11: { id: 11, name: 'Quà tương lai', owner: 1, product: 50, unit: 7, quantity: 2,
                point_cost: 100, point_type: 3, active: true, valid_from: '2999-01-01T00:00:00Z' } },
        });
        await assert.rejects(() => redeem.redeem(self, { owner: 1, customer: 5, reward_item: 11 }), /ngoài thời gian áp dụng/);
        assert.equal(calls.order_write.length, 0);
    });
});
