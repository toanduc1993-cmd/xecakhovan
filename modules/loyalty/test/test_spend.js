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
function eligDb({ policies = [], conditions = [] } = {}) {
    return {
        app: { logger: { warn() {}, info() {} } },
        getModel: (name) => {
            if (name === 'loyalty.spend.policy') {
                return { active_policies_for: async () => policies };
            }
            if (name === 'loyalty.spend.policy.condition') {
                return { search: async () => conditions };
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
