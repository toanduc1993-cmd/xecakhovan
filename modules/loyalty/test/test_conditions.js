const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const CustomerGroupCondition = require('../providers/conditions/customer_group');
const MemberTierCondition = require('../providers/conditions/member_tier');
const ProductCondition = require('../providers/conditions/product');
const ProductCategoryCondition = require('../providers/conditions/product_category');
const ProductComboCondition = require('../providers/conditions/product_combo');

// ─── CustomerGroupCondition ───
describe('CustomerGroupCondition', () => {
    it('returns true when no groups configured', async () => {
        const c = new CustomerGroupCondition({ customer_groups: [] });
        assert.equal(await c.check({ customer: 1 }, null), true);
    });

    it('returns false when no customer in context', async () => {
        const c = new CustomerGroupCondition({ customer_groups: [{ id: 1 }] });
        assert.equal(await c.check({}, null), false);
    });

    it('returns true when customer is in group', async () => {
        const c = new CustomerGroupCondition({ customer_groups: [{ id: 10 }, { id: 20 }] });
        const db = {
            getModel: () => ({
                first: async () => ({ id: 1, customer: 5, customer_group: 10 }),
            }),
        };
        assert.equal(await c.check({ customer: 5 }, db), true);
    });

    it('returns false when customer is not in group', async () => {
        const c = new CustomerGroupCondition({ customer_groups: [{ id: 10 }] });
        const db = {
            getModel: () => ({
                first: async () => null,
            }),
        };
        assert.equal(await c.check({ customer: 5 }, db), false);
    });
});

// ─── MemberTierCondition ───
describe('MemberTierCondition', () => {
    it('returns true when no tiers configured', async () => {
        const c = new MemberTierCondition({ tiers: [] });
        assert.equal(await c.check({ owner: 1, customer: 1 }, null), true);
    });

    it('returns false when member not found', async () => {
        const c = new MemberTierCondition({ tiers: [{ id: 1 }] });
        const db = {
            getModel: (name) => {
                if (name === 'loyalty.member') return { first: async () => null };
                return { _search: async () => [] };
            },
        };
        assert.equal(await c.check({ owner: 1, customer: 1 }, db), false);
    });

    it('returns true when member has matching tier via loyalty_member_tier', async () => {
        const c = new MemberTierCondition({ tiers: [{ id: 5 }, { id: 10 }] });
        const db = {
            getModel: (name) => {
                if (name === 'loyalty.member') return { first: async () => ({ id: 100, tier: null }) };
                if (name === 'loyalty.member.tier') return {
                    _search: async () => [
                        { member: 100, point_type: 1, tier: 5 },
                    ],
                };
                return {};
            },
        };
        assert.equal(await c.check({ owner: 1, customer: 1 }, db), true);
    });

    it('returns false when member tiers do not match', async () => {
        const c = new MemberTierCondition({ tiers: [{ id: 99 }] });
        const db = {
            getModel: (name) => {
                if (name === 'loyalty.member') return { first: async () => ({ id: 100 }) };
                if (name === 'loyalty.member.tier') return {
                    _search: async () => [
                        { member: 100, point_type: 1, tier: 5 },
                    ],
                };
                return {};
            },
        };
        assert.equal(await c.check({ owner: 1, customer: 1 }, db), false);
    });
});

// ─── ProductCondition ───
describe('ProductCondition', () => {
    it('returns true when no products configured', async () => {
        const c = new ProductCondition({ products: [] });
        assert.equal(await c.check({}, null), true);
    });

    it('returns false when no lines in context', async () => {
        const c = new ProductCondition({ products: [{ id: 1 }] });
        assert.equal(await c.check({}, null), false);
        assert.equal(await c.check({ lines: [] }, null), false);
    });

    it('returns true when order contains matching product', async () => {
        const c = new ProductCondition({ products: [{ id: 5 }] });
        const ctx = { lines: [{ product: 3 }, { product: 5 }] };
        assert.equal(await c.check(ctx, null), true);
    });

    it('returns false when no matching product', async () => {
        const c = new ProductCondition({ products: [{ id: 99 }] });
        const ctx = { lines: [{ product: 1 }, { product: 2 }] };
        assert.equal(await c.check(ctx, null), false);
    });
});

// ─── ProductCategory ───
describe('ProductCategoryCondition', () => {
    it('returns true when no categories configured', async () => {
        const c = new ProductCategoryCondition({ categories: [] });
        assert.equal(await c.check({}, null), true);
    });

    it('returns true when order has product in matching category', async () => {
        const c = new ProductCategoryCondition({ categories: [{ id: 10 }] });
        const db = {
            getModel: () => ({
                search: async () => [
                    { id: 1, category_id: 10 },
                    { id: 2, category_id: 20 },
                ],
            }),
        };
        const ctx = { lines: [{ product: 1 }, { product: 2 }] };
        assert.equal(await c.check(ctx, db), true);
    });

    it('returns false when no products match category', async () => {
        const c = new ProductCategoryCondition({ categories: [{ id: 99 }] });
        const db = {
            getModel: () => ({
                search: async () => [{ id: 1, category_id: 10 }],
            }),
        };
        const ctx = { lines: [{ product: 1 }] };
        assert.equal(await c.check(ctx, db), false);
    });
});

// ─── ProductComboCondition ───
describe('ProductComboCondition', () => {
    const mockDb = (products) => ({
        getModel: () => ({
            search: async () => products,
        }),
    });

    it('any_combo: true if at least one combo', async () => {
        const c = new ProductComboCondition({ mode: 'any_combo' });
        const db = mockDb([{ id: 1, is_combo: false }, { id: 2, is_combo: true }]);
        const ctx = { lines: [{ product: 1 }, { product: 2 }] };
        assert.equal(await c.check(ctx, db), true);
    });

    it('only_combo: true only if all are combos', async () => {
        const c = new ProductComboCondition({ mode: 'only_combo' });
        const db = mockDb([{ id: 1, is_combo: true }, { id: 2, is_combo: true }]);
        const ctx = { lines: [{ product: 1 }, { product: 2 }] };
        assert.equal(await c.check(ctx, db), true);
    });

    it('only_combo: false if mixed', async () => {
        const c = new ProductComboCondition({ mode: 'only_combo' });
        const db = mockDb([{ id: 1, is_combo: true }, { id: 2, is_combo: false }]);
        const ctx = { lines: [{ product: 1 }, { product: 2 }] };
        assert.equal(await c.check(ctx, db), false);
    });

    it('only_non_combo: true if all non-combo', async () => {
        const c = new ProductComboCondition({ mode: 'only_non_combo' });
        const db = mockDb([{ id: 1, is_combo: false }]);
        const ctx = { lines: [{ product: 1 }] };
        assert.equal(await c.check(ctx, db), true);
    });

    it('any_non_combo: true if at least one non-combo', async () => {
        const c = new ProductComboCondition({ mode: 'any_non_combo' });
        const db = mockDb([{ id: 1, is_combo: true }, { id: 2, is_combo: false }]);
        const ctx = { lines: [{ product: 1 }, { product: 2 }] };
        assert.equal(await c.check(ctx, db), true);
    });

    it('returns false for empty lines', async () => {
        const c = new ProductComboCondition({ mode: 'any_combo' });
        assert.equal(await c.check({ lines: [] }, null), false);
        assert.equal(await c.check({}, null), false);
    });
});
