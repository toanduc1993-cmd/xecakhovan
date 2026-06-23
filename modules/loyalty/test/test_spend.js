const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const MaxRedemptionsCondition = require('../providers/spend/max_redemptions');
const PointsRangeCondition = require('../providers/spend/points_range');
const spend = require('../lib/spend');

// ─── PointsRangeCondition ───
describe('[SpendCondition] points_range', () => {
    it('should allow when no min/max configured', async () => {
        const c = new PointsRangeCondition({});
        assert.equal(await c.check({ amount_points: 100 }, null), true);
    });
    it('should reject when below min_points', async () => {
        const c = new PointsRangeCondition({ min_points: 50 });
        assert.equal(await c.check({ amount_points: 30 }, null), false);
    });
    it('should reject when above max_points', async () => {
        const c = new PointsRangeCondition({ max_points: 200 });
        assert.equal(await c.check({ amount_points: 300 }, null), false);
    });
    it('should allow within range', async () => {
        const c = new PointsRangeCondition({ min_points: 50, max_points: 200 });
        assert.equal(await c.check({ amount_points: 100 }, null), true);
    });
    it('should reject when amount missing', async () => {
        const c = new PointsRangeCondition({ min_points: 1 });
        assert.equal(await c.check({}, null), false);
    });
});

// ─── MaxRedemptionsCondition ───
describe('[SpendCondition] max_redemptions', () => {
    const mockDb = (count) => ({
        getModel: () => ({ count: async () => count }),
    });

    it('should allow when no limit configured', async () => {
        const c = new MaxRedemptionsCondition({});
        assert.equal(await c.check({ member: 1, point_type: 1 }, mockDb(99)), true);
    });
    it('should allow when used < limit', async () => {
        const c = new MaxRedemptionsCondition({ limit: 3 });
        assert.equal(await c.check({ member: 1, point_type: 1 }, mockDb(2)), true);
    });
    it('should reject when used >= limit', async () => {
        const c = new MaxRedemptionsCondition({ limit: 1 });
        assert.equal(await c.check({ member: 1, point_type: 1 }, mockDb(1)), false);
    });
    it('should allow when no member in context', async () => {
        const c = new MaxRedemptionsCondition({ limit: 1 });
        assert.equal(await c.check({}, mockDb(5)), true);
    });
});

// ─── spend.check_eligibility ───
function eligDb({ policies = [], conditions = [], limits = [], member = { id: 1 }, memberTier = null } = {}) {
    return {
        app: { logger: { warn() {}, info() {} } },
        getModel: (name) => {
            if (name === 'loyalty.spend.policy') {
                return { active_policies_for: async () => policies };
            }
            if (name === 'loyalty.spend.policy.condition') {
                return { search: async () => conditions };
            }
            if (name === 'loyalty.spend.policy.limit') {
                return { search: async () => limits };
            }
            if (name === 'loyalty.member') {
                return { first: async () => member };
            }
            if (name === 'loyalty.member.tier') {
                return { first: async () => (memberTier != null ? { tier: memberTier } : null) };
            }
            return {};
        },
    };
}

describe('[SpendEngine] check_eligibility', () => {
    it('should allow when no active policy', async () => {
        const r = await spend.check_eligibility(eligDb({ policies: [] }),
            { owner: 1, point_type: 1, amount_points: 100 });
        assert.equal(r.allowed, true);
        assert.equal(r.policy_id, null);
    });

    it('should allow when policy has no conditions', async () => {
        const r = await spend.check_eligibility(
            eligDb({ policies: [{ id: 7, name: 'P', conditions_logic: 'AND' }], conditions: [] }),
            { owner: 1, point_type: 1, amount_points: 100 });
        assert.equal(r.allowed, true);
        assert.equal(r.policy_id, 7);
    });

    it('should reject (AND) when points_range condition fails', async () => {
        const r = await spend.check_eligibility(
            eligDb({
                policies: [{ id: 7, name: 'Giới hạn', conditions_logic: 'AND' }],
                conditions: [{ condition_provider: 'points_range', config: { max_points: 50 } }],
            }),
            { owner: 1, point_type: 1, amount_points: 100 });
        assert.equal(r.allowed, false);
        assert.equal(r.policy_id, 7);
        assert.ok(/Giới hạn/.test(r.reason));
    });

    it('should allow (OR) when one condition passes', async () => {
        const r = await spend.check_eligibility(
            eligDb({
                policies: [{ id: 7, name: 'P', conditions_logic: 'OR' }],
                conditions: [
                    { condition_provider: 'points_range', config: { max_points: 50 } }, // fail
                    { condition_provider: 'points_range', config: { min_points: 10 } }, // pass
                ],
            }),
            { owner: 1, point_type: 1, amount_points: 100 });
        assert.equal(r.allowed, true);
    });

    it('should treat unknown provider as fail', async () => {
        const r = await spend.check_eligibility(
            eligDb({
                policies: [{ id: 7, name: 'P', conditions_logic: 'AND' }],
                conditions: [{ condition_provider: 'does_not_exist', config: {} }],
            }),
            { owner: 1, point_type: 1, amount_points: 100 });
        assert.equal(r.allowed, false);
    });
});

// ─── Applied policy: trần điểm/lần (spend_limit) ───
describe('[SpendEngine] applied limit (cap)', () => {
    it('should reject when amount exceeds flat max_points cap', async () => {
        const r = await spend.check_eligibility(
            eligDb({
                policies: [{ id: 7, name: 'P', conditions_logic: 'AND' }],
                limits: [{ limit_provider: 'max_points', config: { max_points: 80 } }],
            }),
            { owner: 1, point_type: 1, amount_points: 100 });
        assert.equal(r.allowed, false);
        assert.equal(r.cap, 80);
    });

    it('should allow within cap and return cap', async () => {
        const r = await spend.check_eligibility(
            eligDb({
                policies: [{ id: 7, name: 'P', conditions_logic: 'AND' }],
                limits: [{ limit_provider: 'max_points', config: { max_points: 80 } }],
            }),
            { owner: 1, point_type: 1, amount_points: 50 });
        assert.equal(r.allowed, true);
        assert.equal(r.cap, 80);
    });

    it('tier_max_points: Vàng=100 cho phép 100, chặn 120', async () => {
        const policies = [{ id: 7, name: 'Hạng', conditions_logic: 'AND' }];
        const limits = [{ limit_provider: 'tier_max_points', config: {
            by_tier: [{ tier: { id: 12 }, max_points: 100 }, { tier: { id: 11 }, max_points: 80 }],
        } }];
        const okGold = await spend.check_eligibility(
            eligDb({ policies, limits, member: { id: 9 }, memberTier: 12 }),
            { owner: 1, customer: 5, member: 9, point_type: 1, amount_points: 100 });
        assert.equal(okGold.allowed, true);
        const overGold = await spend.check_eligibility(
            eligDb({ policies, limits, member: { id: 9 }, memberTier: 12 }),
            { owner: 1, customer: 5, member: 9, point_type: 1, amount_points: 120 });
        assert.equal(overGold.allowed, false);
        assert.equal(overGold.cap, 100);
    });

    it('tier_max_points: Bạc=80 chặn 90', async () => {
        const r = await spend.check_eligibility(
            eligDb({
                policies: [{ id: 7, name: 'Hạng', conditions_logic: 'AND' }],
                limits: [{ limit_provider: 'tier_max_points', config: {
                    by_tier: [{ tier: { id: 12 }, max_points: 100 }, { tier: { id: 11 }, max_points: 80 }],
                } }],
                member: { id: 9 }, memberTier: 11,
            }),
            { owner: 1, customer: 5, member: 9, point_type: 1, amount_points: 90 });
        assert.equal(r.allowed, false);
        assert.equal(r.cap, 80);
    });

    it('tier_max_points: hạng không khai báo dùng default_max_points', async () => {
        const r = await spend.check_eligibility(
            eligDb({
                policies: [{ id: 7, name: 'Hạng', conditions_logic: 'AND' }],
                limits: [{ limit_provider: 'tier_max_points', config: {
                    by_tier: [{ tier: { id: 12 }, max_points: 100 }], default_max_points: 50,
                } }],
                member: { id: 9 }, memberTier: 99,
            }),
            { owner: 1, customer: 5, member: 9, point_type: 1, amount_points: 60 });
        assert.equal(r.allowed, false);
        assert.equal(r.cap, 50);
    });

    it('order_value_percent: chặn khi tiền trừ > 50% giá trị đơn', async () => {
        // order_total=1,000,000; vpp=1000 → 50% = 500,000đ = 500 điểm. 600 điểm bị chặn.
        const r = await spend.check_eligibility(
            eligDb({
                policies: [{ id: 7, name: 'P', conditions_logic: 'AND' }],
                limits: [{ limit_provider: 'order_value_percent', config: { percent: 50 } }],
            }),
            { owner: 1, point_type: 1, amount_points: 600, order_total: 1000000, value_per_point: 1000 });
        assert.equal(r.allowed, false);
        assert.equal(r.cap, 500);
    });

    it('order_value_percent: cho phép trong 50%', async () => {
        const r = await spend.check_eligibility(
            eligDb({
                policies: [{ id: 7, name: 'P', conditions_logic: 'AND' }],
                limits: [{ limit_provider: 'order_value_percent', config: { percent: 50 } }],
            }),
            { owner: 1, point_type: 1, amount_points: 500, order_total: 1000000, value_per_point: 1000 });
        assert.equal(r.allowed, true);
        assert.equal(r.cap, 500);
    });

    it('order_value_percent: không có đơn (đổi quà) → không chặn', async () => {
        const r = await spend.check_eligibility(
            eligDb({
                policies: [{ id: 7, name: 'P', conditions_logic: 'AND' }],
                limits: [{ limit_provider: 'order_value_percent', config: { percent: 50 } }],
            }),
            { owner: 1, point_type: 1, amount_points: 999 });
        assert.equal(r.allowed, true);
        assert.equal(r.cap, null);
    });

    it('cap = min của nhiều limit', async () => {
        const r = await spend.check_eligibility(
            eligDb({
                policies: [{ id: 7, name: 'P', conditions_logic: 'AND' }],
                limits: [
                    { limit_provider: 'max_points', config: { max_points: 80 } },
                    { limit_provider: 'tier_max_points', config: { by_tier: [{ tier: { id: 12 }, max_points: 60 }] } },
                ],
                member: { id: 9 }, memberTier: 12,
            }),
            { owner: 1, customer: 5, member: 9, point_type: 1, amount_points: 70 });
        assert.equal(r.allowed, false);
        assert.equal(r.cap, 60);
    });
});

const MaxPointsLimit = require('../providers/spend/max_points');
const TierMaxPointsLimit = require('../providers/spend/tier_max_points');
const OrderValuePercentLimit = require('../providers/spend/order_value_percent');

describe('[SpendLimit] providers', () => {
    it('max_points returns cap, Infinity when unset', async () => {
        assert.equal(await new MaxPointsLimit({ max_points: 100 }).calculate({}, null), 100);
        assert.equal(await new MaxPointsLimit({}).calculate({}, null), Infinity);
    });

    it('tier_max_points returns per-tier cap', async () => {
        const db = {
            getModel: (name) => {
                if (name === 'loyalty.member.tier') return { first: async () => ({ tier: 12 }) };
                return {};
            },
        };
        const p = new TierMaxPointsLimit({ by_tier: [{ tier: { id: 12 }, max_points: 100 }] });
        assert.equal(await p.calculate({ member: 9, point_type: 1 }, db), 100);
    });

    it('tier_max_points falls back to default / Infinity', async () => {
        const db = { getModel: () => ({ first: async () => ({ tier: 99 }) }) };
        const p1 = new TierMaxPointsLimit({ by_tier: [{ tier: { id: 12 }, max_points: 100 }], default_max_points: 50 });
        assert.equal(await p1.calculate({ member: 9, point_type: 1 }, db), 50);
        const p2 = new TierMaxPointsLimit({ by_tier: [{ tier: { id: 12 }, max_points: 100 }] });
        assert.equal(await p2.calculate({ member: 9, point_type: 1 }, db), Infinity);
    });

    it('order_value_percent: cap = floor(order_total% / vpp), Infinity khi thiếu đơn', async () => {
        const p = new OrderValuePercentLimit({ percent: 50 });
        assert.equal(await p.calculate({ order_total: 1000000, value_per_point: 1000 }, null), 500);
        assert.equal(await p.calculate({ value_per_point: 1000 }, null), Infinity);
        assert.equal(await new OrderValuePercentLimit({}).calculate({ order_total: 1000000, value_per_point: 1000 }, null), Infinity);
    });
});
