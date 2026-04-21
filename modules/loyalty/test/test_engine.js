const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const engine = require('../lib/engine');

function makeDb({ conditions = [], rewards = [], programs = {} } = {}) {
    const log = {
        warn: () => {},
        info: () => {},
        error: () => {},
    };
    return {
        app: { logger: log },
        getModel: (name, opts) => {
            if (name === 'loyalty.program.condition') {
                return {
                    search: async () => conditions,
                };
            }
            if (name === 'loyalty.program.reward') {
                return {
                    search: async () => rewards,
                };
            }
            if (name === 'loyalty.program') {
                return {
                    findById: async (id) => programs[id] || null,
                };
            }
            return {};
        },
    };
}

// ─── Engine evaluate ───
describe('engine.evaluate', () => {
    it('returns rewards when no conditions (autopass)', async () => {
        const db = makeDb({
            conditions: [],
            rewards: [
                { id: 1, reward_provider: 'fixed_points', point_type: 1, config: { points: 10 } },
            ],
        });
        const program = { id: 1, conditions_logic: 'AND' };
        const results = await engine.evaluate(program, {}, db);
        assert.equal(results.length, 1);
        assert.equal(results[0].points, 10);
        assert.equal(results[0].point_type, 1);
    });

    it('returns empty when conditions fail (AND)', async () => {
        const db = makeDb({
            conditions: [
                { id: 1, condition_provider: 'product', config: { products: [{ id: 99 }] } },
            ],
            rewards: [
                { id: 1, reward_provider: 'fixed_points', point_type: 1, config: { points: 10 } },
            ],
        });
        const program = { id: 1, conditions_logic: 'AND' };
        const ctx = { lines: [{ product: 1 }] };
        const results = await engine.evaluate(program, ctx, db);
        assert.equal(results.length, 0);
    });

    it('passes when any condition true (OR logic)', async () => {
        const db = makeDb({
            conditions: [
                { id: 1, condition_provider: 'product', config: { products: [{ id: 99 }] } },
                { id: 2, condition_provider: 'product', config: { products: [{ id: 1 }] } },
            ],
            rewards: [
                { id: 1, reward_provider: 'fixed_points', point_type: 1, config: { points: 5 } },
            ],
        });
        const program = { id: 1, conditions_logic: 'OR' };
        const ctx = { lines: [{ product: 1 }] };
        const results = await engine.evaluate(program, ctx, db);
        assert.equal(results.length, 1);
        assert.equal(results[0].points, 5);
    });

    it('skips rewards with 0 points', async () => {
        const db = makeDb({
            conditions: [],
            rewards: [
                { id: 1, reward_provider: 'fixed_points', point_type: 1, config: { points: 0 } },
                { id: 2, reward_provider: 'fixed_points', point_type: 1, config: { points: 10 } },
            ],
        });
        const program = { id: 1, conditions_logic: 'AND' };
        const results = await engine.evaluate(program, {}, db);
        assert.equal(results.length, 1);
        assert.equal(results[0].points, 10);
    });

    it('detects circular program references', async () => {
        const db = makeDb({
            conditions: [],
            rewards: [{ id: 1, reward_provider: 'run_program', config: { program_id: 1 } }],
            programs: {
                1: { id: 1, trigger: 'manual', active: true },
            },
        });
        const program = { id: 1, conditions_logic: 'AND' };
        const results = await engine.evaluate(program, {}, db);
        // Should return empty because of circular detection
        assert.equal(results.length, 0);
    });

    it('runs sub-program via run_program reward', async () => {
        const subConditions = [];
        const subRewards = [
            { id: 10, reward_provider: 'fixed_points', point_type: 2, config: { points: 7 } },
        ];
        const db = {
            app: { logger: { warn: () => {}, info: () => {}, error: () => {} } },
            getModel: (name) => {
                if (name === 'loyalty.program.condition') {
                    return { search: async ([filter]) => {
                        // parent program has run_program reward, sub has fixed_points
                        return filter[2] === 1 ? [] : subConditions;
                    }};
                }
                if (name === 'loyalty.program.reward') {
                    return { search: async ([filter]) => {
                        return filter[2] === 1
                            ? [{ id: 1, reward_provider: 'run_program', config: { program_id: 2 } }]
                            : subRewards;
                    }};
                }
                if (name === 'loyalty.program') {
                    return {
                        findById: async (id) => {
                            if (id === 2) return { id: 2, trigger: 'manual', active: true, conditions_logic: 'AND' };
                            return null;
                        },
                    };
                }
                return {};
            },
        };
        const program = { id: 1, conditions_logic: 'AND' };
        const results = await engine.evaluate(program, {}, db);
        assert.equal(results.length, 1);
        assert.equal(results[0].points, 7);
        assert.equal(results[0].point_type, 2);
    });

    it('skips sub-program if not manual trigger', async () => {
        const db = makeDb({
            conditions: [],
            rewards: [{ id: 1, reward_provider: 'run_program', config: { program_id: 2 } }],
            programs: {
                2: { id: 2, trigger: 'order_created', active: true },
            },
        });
        const program = { id: 1, conditions_logic: 'AND' };
        const results = await engine.evaluate(program, {}, db);
        assert.equal(results.length, 0);
    });

    it('skips sub-program if inactive', async () => {
        const db = makeDb({
            conditions: [],
            rewards: [{ id: 1, reward_provider: 'run_program', config: { program_id: 2 } }],
            programs: {
                2: { id: 2, trigger: 'manual', active: false },
            },
        });
        const program = { id: 1, conditions_logic: 'AND' };
        const results = await engine.evaluate(program, {}, db);
        assert.equal(results.length, 0);
    });

    it('handles unknown condition provider gracefully', async () => {
        const db = makeDb({
            conditions: [
                { id: 1, condition_provider: 'does_not_exist', config: {} },
            ],
            rewards: [
                { id: 1, reward_provider: 'fixed_points', point_type: 1, config: { points: 10 } },
            ],
        });
        const program = { id: 1, conditions_logic: 'AND' };
        const results = await engine.evaluate(program, {}, db);
        // Unknown provider = false, AND logic fails
        assert.equal(results.length, 0);
    });

    it('handles unknown reward provider gracefully', async () => {
        const db = makeDb({
            conditions: [],
            rewards: [
                { id: 1, reward_provider: 'does_not_exist', point_type: 1, config: {} },
            ],
        });
        const program = { id: 1, conditions_logic: 'AND' };
        const results = await engine.evaluate(program, {}, db);
        assert.equal(results.length, 0);
    });
});

// ─── Engine edge cases (uncovered branches) ───
describe('engine.evaluate — edge cases', () => {
    it('skips condition when provider check throws', async () => {
        const db = makeDb({
            conditions: [
                { id: 1, condition_provider: 'product', config: { products: [{ id: 1 }] } },
            ],
            rewards: [
                { id: 1, reward_provider: 'fixed_points', point_type: 1, config: { points: 5 } },
            ],
        });
        // Override check to throw
        db.getModel = (name) => {
            if (name === 'loyalty.program.condition') return { search: async () => [{ id: 1, condition_provider: 'product', config: {} }] };
            if (name === 'loyalty.program.reward') return { search: async () => [{ id: 1, reward_provider: 'fixed_points', point_type: 1, config: { points: 5 } }] };
            return {};
        };
        // Monkey-patch providers.create to throw for condition
        const providers = require('../providers');
        const origCreate = providers.create.bind(providers);
        providers.create = (type, name, config) => {
            if (type === 'condition') throw new Error('provider exploded');
            return origCreate(type, name, config);
        };
        const program = { id: 99, conditions_logic: 'AND' };
        const results = await engine.evaluate(program, {}, db);
        // condition threw → treated as false → AND fails → no awards
        assert.equal(results.length, 0);
        providers.create = origCreate;
    });

    it('skips reward when calculate throws', async () => {
        const db = makeDb({
            conditions: [],
            rewards: [
                { id: 1, reward_provider: 'fixed_points', point_type: 1, config: { points: 10 } },
            ],
        });
        const providers = require('../providers');
        const origCreate = providers.create.bind(providers);
        providers.create = (type, name, config) => {
            if (type === 'reward') return { calculate: async () => { throw new Error('calc failed'); } };
            return origCreate(type, name, config);
        };
        const program = { id: 88, conditions_logic: 'AND' };
        const results = await engine.evaluate(program, {}, db);
        assert.equal(results.length, 0);
        providers.create = origCreate;
    });

    it('skips run_program reward with no program_id', async () => {
        const db = makeDb({
            conditions: [],
            rewards: [
                { id: 1, reward_provider: 'run_program', point_type: 1, config: {} },
            ],
        });
        const program = { id: 77, conditions_logic: 'AND' };
        const results = await engine.evaluate(program, {}, db);
        assert.equal(results.length, 0);
    });

    it('skips run_program reward when sub-program not found', async () => {
        const db = makeDb({
            conditions: [],
            rewards: [
                { id: 1, reward_provider: 'run_program', point_type: 1, config: { program_id: 999 } },
            ],
            programs: {},  // 999 not in programs → returns null
        });
        const program = { id: 76, conditions_logic: 'AND' };
        const results = await engine.evaluate(program, {}, db);
        assert.equal(results.length, 0);
    });

    it('skips run_program reward when findById throws', async () => {
        const db = makeDb({ conditions: [], rewards: [] });
        db.getModel = (name, opts) => {
            if (name === 'loyalty.program.condition') return { search: async () => [] };
            if (name === 'loyalty.program.reward') return {
                search: async () => [{ id: 1, reward_provider: 'run_program', point_type: 1, config: { program_id: 555 } }],
            };
            if (name === 'loyalty.program') return {
                findById: async () => { throw new Error('DB error'); },
            };
            return {};
        };
        const program = { id: 75, conditions_logic: 'AND' };
        const results = await engine.evaluate(program, {}, db);
        assert.equal(results.length, 0);
    });

    it('detects circular program reference', async () => {
        const db = makeDb({ conditions: [], rewards: [] });
        const visited = new Set([10]);
        const program = { id: 10, conditions_logic: 'AND' };
        const results = await engine.evaluate(program, {}, db, visited);
        assert.equal(results.length, 0);
    });
});
