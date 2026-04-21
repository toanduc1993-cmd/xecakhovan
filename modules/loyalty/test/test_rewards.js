const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { BaseProvider, BaseCondition, BaseReward, BaseTrigger } = require('../providers/base');
const RunProgramReward = require('../providers/rewards/run_program');
const FixedPointsReward = require('../providers/rewards/fixed_points');
const OrderValuePointsReward = require('../providers/rewards/order_value_points');

// ─── Base providers ───
describe('BaseProvider', () => {
    it('stores opts from constructor', () => {
        const p = new BaseProvider({ key: 'val' });
        assert.equal(p.opts.key, 'val');
    });
    it('defaults opts to empty object', () => {
        const p = new BaseProvider();
        assert.deepEqual(p.opts, {});
    });
});

describe('BaseCondition', () => {
    it('check() returns true by default', async () => {
        const c = new BaseCondition();
        assert.equal(await c.check({}, null), true);
    });
});

describe('BaseReward', () => {
    it('calculate() returns 0 by default', async () => {
        const r = new BaseReward();
        assert.equal(await r.calculate({}, null), 0);
    });
});

describe('BaseTrigger', () => {
    it('can be instantiated', () => {
        const t = new BaseTrigger({ x: 1 });
        assert.equal(t.opts.x, 1);
    });
});

describe('RunProgramReward', () => {
    it('calculate() returns 0 (handled by engine)', async () => {
        const r = new RunProgramReward();
        assert.equal(await r.calculate({}, null), 0);
    });
});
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

    it('applies include_discount for combo products', async () => {
        const r = make({ per_amount: 10000, points_per_step: 1, include_discount: true });
        const ctx = {
            lines: [
                { product: 1, price: 50000, quantity: 2, discount: 5000, discount_rate: 10 },
                // lineValue = 100000 - 10000(disc) - 10000(rate) = 80000
            ],
        };
        assert.equal(await r.calculate(ctx, mockDb), 8);
    });

    it('returns pts without cap when max_points is not set', async () => {
        const r = make({ per_amount: 10000, points_per_step: 1 });
        const ctx = { lines: [{ product: 1, price: 50000, quantity: 1 }] };
        assert.equal(await r.calculate(ctx, mockDb), 5); // no cap
    });

    it('returns 0 when lines have no product field', async () => {
        const r = make({ per_amount: 10000, points_per_step: 1 });
        const ctx = { lines: [{ price: 50000, quantity: 1 }] };
        assert.equal(await r.calculate(ctx, mockDb), 0);
    });
});

// ─── ProductValuePointsReward — missing branches ───
describe('ProductValuePointsReward — edge cases', () => {
    const make = (opts) => new ProductValuePointsReward(opts);

    it('returns 0 when no ctx.lines', async () => {
        const r = make({ products: [{ id: 1 }], per_amount: 10000, points_per_step: 1 });
        assert.equal(await r.calculate({}, null), 0);
        assert.equal(await r.calculate({ lines: [] }, null), 0);
    });

    it('returns 0 when products is undefined (uses || [] fallback)', async () => {
        const r = make({ per_amount: 10000, points_per_step: 1 }); // no products key
        assert.equal(await r.calculate({ lines: [{ product: 1, price: 10000, quantity: 1 }] }, null), 0);
    });

    it('handles products as raw numeric ids (p.id falsy → uses p directly)', async () => {
        const r = make({ products: [1, 2], per_amount: 10000, points_per_step: 1 });
        const ctx = { lines: [{ product: 1, price: 50000, quantity: 1 }] };
        assert.equal(await r.calculate(ctx, null), 5);
    });

    it('returns 0 when per_amount or step is invalid', async () => {
        const ctx = { lines: [{ product: 1, price: 10000, quantity: 1 }] };
        assert.equal(await make({ products: [{ id: 1 }], per_amount: 'bad', points_per_step: 1 }).calculate(ctx, null), 0);
        assert.equal(await make({ products: [{ id: 1 }], per_amount: 10000, points_per_step: 0 }).calculate(ctx, null), 0);
        assert.equal(await make({ products: [{ id: 1 }], per_amount: 10000, points_per_step: 'x' }).calculate(ctx, null), 0);
    });

    it('clamps negative line value to 0 with oversized discount', async () => {
        const r = make({ products: [{ id: 1 }], per_amount: 10000, points_per_step: 1, include_discount: true });
        const ctx = { lines: [{ product: 1, price: 10000, quantity: 1, discount: 20000, discount_rate: 0 }] };
        assert.equal(await r.calculate(ctx, null), 0);
    });
});

// ─── ComboValuePointsReward — missing branches ───
describe('ComboValuePointsReward — edge cases', () => {
    const make = (opts) => new ComboValuePointsReward(opts);
    const mockDb = {
        getModel: () => ({
            search: async ([filter]) => {
                const all = [{ id: 1, is_combo: true }, { id: 2, is_combo: false }];
                return all.filter(p => (filter[2] || []).includes(p.id));
            },
        }),
    };

    it('returns 0 when per_amount is invalid', async () => {
        const r = make({ per_amount: 'bad', points_per_step: 1 });
        const ctx = { lines: [{ product: 1, price: 10000, quantity: 1 }] };
        assert.equal(await r.calculate(ctx, mockDb), 0);
    });

    it('returns 0 when step is invalid', async () => {
        const r = make({ per_amount: 10000, points_per_step: 'bad' });
        const ctx = { lines: [{ product: 1, price: 10000, quantity: 1 }] };
        assert.equal(await r.calculate(ctx, mockDb), 0);
    });

    it('returns 0 when ctx.lines is missing or empty', async () => {
        const r = make({ per_amount: 10000, points_per_step: 1 });
        assert.equal(await r.calculate({}, mockDb), 0);
        assert.equal(await r.calculate({ lines: [] }, mockDb), 0);
    });

    it('returns 0 when combo lines total is 0', async () => {
        const r = make({ per_amount: 10000, points_per_step: 1 });
        const ctx = { lines: [{ product: 1, price: 0, quantity: 10 }] };
        assert.equal(await r.calculate(ctx, mockDb), 0);
    });
});

// ─── Provider registry ───
describe('Provider registry — list / describe / has / create / register', () => {
    const registry = require('../providers');

    it('list returns registered names for known kind', () => {
        const conditions = registry.list('condition');
        assert.ok(conditions.includes('customer_group'));
        assert.ok(conditions.includes('product'));
    });

    it('list returns empty array for unknown kind', () => {
        assert.deepEqual(registry.list('nonexistent_kind'), []);
    });

    it('describe returns metadata array for known kind', () => {
        const meta = registry.describe('reward');
        assert.ok(Array.isArray(meta));
        assert.ok(meta.length > 0);
        assert.ok(meta[0].id);
    });

    it('describe returns empty array for unknown kind', () => {
        assert.deepEqual(registry.describe('nonexistent_kind'), []);
    });

    it('has returns true for registered provider', () => {
        assert.equal(registry.has('reward', 'fixed_points'), true);
    });

    it('has returns false for unregistered provider name', () => {
        assert.equal(registry.has('reward', 'no_such_reward'), false);
    });

    it('has returns false for unknown kind', () => {
        assert.equal(registry.has('no_such_kind', 'fixed_points'), false);
    });

    it('create returns instance for registered provider', () => {
        const r = registry.create('reward', 'fixed_points', { points: 7 });
        assert.equal(typeof r.calculate, 'function');
    });

    it('create throws for unknown provider name', () => {
        assert.throws(() => registry.create('condition', 'no_such_cond', {}), /provider not found/);
    });

    it('register throws for unknown provider kind', () => {
        assert.throws(() => registry.register('no_such_kind', 'foo', class {}), /unknown provider kind/);
    });
});
