const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const FixedPointsReward = require('../providers/rewards/fixed_points');
const OrderValuePointsReward = require('../providers/rewards/order_value_points');
const ProductValuePointsReward = require('../providers/rewards/product_value_points');
const ComboValuePointsReward = require('../providers/rewards/combo_value_points');

// ─── FixedPointsReward ───
describe('FixedPointsReward', () => {
    it('returns configured points', async () => {
        const r = new FixedPointsReward({ points: 10 });
        assert.equal(await r.calculate({}, null), 10);
    });

    it('returns 0 for invalid/missing points', async () => {
        assert.equal(await new FixedPointsReward({}).calculate({}, null), 0);
        assert.equal(await new FixedPointsReward({ points: -5 }).calculate({}, null), 0);
        assert.equal(await new FixedPointsReward({ points: 'abc' }).calculate({}, null), 0);
    });

    it('handles string points from config', async () => {
        const r = new FixedPointsReward({ points: '25' });
        assert.equal(await r.calculate({}, null), 25);
    });
});

// ─── OrderValuePointsReward ───
describe('OrderValuePointsReward', () => {
    const make = (opts) => new OrderValuePointsReward(opts);

    it('calculates points based on order value', async () => {
        const r = make({ per_amount: 100000, points_per_step: 1 });
        const ctx = { order: { total_cost: 350000 } };
        assert.equal(await r.calculate(ctx, null), 3);  // floor(350000/100000) * 1
    });

    it('respects max_points cap', async () => {
        const r = make({ per_amount: 10000, points_per_step: 1, max_points: 5 });
        const ctx = { order: { total_cost: 100000 } };
        assert.equal(await r.calculate(ctx, null), 5);  // 10 capped to 5
    });

    it('uses custom field', async () => {
        const r = make({ per_amount: 100000, points_per_step: 2, field: 'total_amount' });
        const ctx = { order: { total_cost: 999999, total_amount: 200000 } };
        assert.equal(await r.calculate(ctx, null), 4);  // floor(200000/100000) * 2
    });

    it('returns 0 for 0 or negative order value', async () => {
        const r = make({ per_amount: 100000, points_per_step: 1 });
        assert.equal(await r.calculate({ order: { total_cost: 0 } }, null), 0);
        assert.equal(await r.calculate({ order: { total_cost: -50000 } }, null), 0);
    });

    it('returns 0 when per_amount is invalid', async () => {
        assert.equal(await make({ per_amount: 0, points_per_step: 1 }).calculate({ order: { total_cost: 100000 } }, null), 0);
        assert.equal(await make({ per_amount: -1, points_per_step: 1 }).calculate({ order: { total_cost: 100000 } }, null), 0);
    });

    it('returns 0 without order', async () => {
        const r = make({ per_amount: 100000, points_per_step: 1 });
        assert.equal(await r.calculate({}, null), 0);
    });
});

// ─── ProductValuePointsReward ───
describe('ProductValuePointsReward', () => {
    const make = (opts) => new ProductValuePointsReward(opts);

    it('calculates points for matching products', async () => {
        const r = make({ products: [{ id: 1 }, { id: 2 }], per_amount: 50000, points_per_step: 1 });
        const ctx = {
            lines: [
                { product: 1, price: 30000, quantity: 2 },   // 60000
                { product: 3, price: 100000, quantity: 1 },  // excluded
                { product: 2, price: 20000, quantity: 1 },   // 20000
            ],
        };
        // total=80000, floor(80000/50000)*1 = 1
        assert.equal(await r.calculate(ctx, null), 1);
    });

    it('applies discount when include_discount is true', async () => {
        const r = make({
            products: [{ id: 1 }],
            per_amount: 10000,
            points_per_step: 1,
            include_discount: true,
        });
        const ctx = {
            lines: [
                { product: 1, price: 50000, quantity: 2, discount: 5000, discount_rate: 10 },
                // lineValue = 50000*2 = 100000
                // discount = 5000*2 = 10000
                // discountRate = 10% of 100000 = 10000
                // final = 100000 - 10000 - 10000 = 80000
            ],
        };
        assert.equal(await r.calculate(ctx, null), 8);
    });

    it('returns 0 for empty product list', async () => {
        const r = make({ products: [], per_amount: 10000, points_per_step: 1 });
        assert.equal(await r.calculate({ lines: [{ product: 1, price: 50000, quantity: 1 }] }, null), 0);
    });

    it('coerces product ids to number for comparison', async () => {
        const r = make({ products: [{ id: '5' }], per_amount: 10000, points_per_step: 1 });
        const ctx = { lines: [{ product: 5, price: 50000, quantity: 1 }] };
        assert.equal(await r.calculate(ctx, null), 5);
    });
});

// ─── ComboValuePointsReward ───
describe('ComboValuePointsReward', () => {
    const make = (opts) => new ComboValuePointsReward(opts);

    const mockDb = {
        getModel: () => ({
            search: async ([filter]) => {
                // Products 1 and 3 are combos
                const all = [
                    { id: 1, is_combo: true },
                    { id: 2, is_combo: false },
                    { id: 3, is_combo: true },
                ];
                const ids = filter[2]; // ['IN', ids]
                return all.filter(p => ids.includes(p.id));
            },
        }),
    };

    it('calculates points only for combo products', async () => {
        const r = make({ per_amount: 10000, points_per_step: 1 });
        const ctx = {
            lines: [
                { product: 1, price: 25000, quantity: 2 },  // combo → 50000
                { product: 2, price: 40000, quantity: 1 },  // not combo
                { product: 3, price: 10000, quantity: 3 },  // combo → 30000
            ],
        };
        // total combo = 80000, floor(80000/10000)*1 = 8
        assert.equal(await r.calculate(ctx, mockDb), 8);
    });

    it('respects max_points', async () => {
        const r = make({ per_amount: 10000, points_per_step: 1, max_points: 3 });
        const ctx = {
            lines: [{ product: 1, price: 50000, quantity: 1 }],
        };
        assert.equal(await r.calculate(ctx, mockDb), 3);
    });

    it('returns 0 when no combo products in order', async () => {
        const r = make({ per_amount: 10000, points_per_step: 1 });
        const ctx = {
            lines: [{ product: 2, price: 50000, quantity: 1 }],
        };
        assert.equal(await r.calculate(ctx, mockDb), 0);
    });
});
