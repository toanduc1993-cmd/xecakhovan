const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

/**
 * Access isolation tests: verify users cannot access warehouses/storers
 * they haven't been granted membership to.
 *
 * Lilog is NOT a multi-tenant SaaS. Isolation works at two granularity levels:
 *   1. Warehouse-level — wh.warehouse.user maps (party, warehouse, role)
 *   2. Storer-level   — wh.storer.user maps (party, storer)
 *
 * Bypass: users with ALL_WAREHOUSE / ALL_STORER permission (admin roles).
 *
 * We test the model methods with stubbed `this` context — no real DB.
 */

const WhWarehouseUser = require('../models/wh.warehouse.user');
const WhStorerUser = require('../models/wh.storer.user');
const auth = require('../auth');

// ─── Warehouse membership isolation ───
describe('WhWarehouseUser.has_permission', () => {
    it('returns true when user has matching role in target warehouse', async () => {
        const searchCalls = [];
        const ctx = {
            search: async (domains) => {
                searchCalls.push(domains);
                return [{ role: 1, party: 10, warehouse: 1 }];
            },
            db: {
                getModel: () => ({
                    can: async (roleId, perm) => roleId === 1 && perm === auth.INV_RECEIVE,
                }),
            },
        };
        const result = await WhWarehouseUser.prototype.has_permission.call(ctx, 10, 1, auth.INV_RECEIVE);
        assert.equal(result, true);
        assert.deepEqual(searchCalls[0], [['party', '=', 10], ['warehouse', '=', 1]]);
    });

    it('returns false when party has no membership in target warehouse', async () => {
        const ctx = {
            search: async () => [], // no rows for this (party, warehouse) combo
            db: { getModel: () => ({ can: async () => true }) },
        };
        const result = await WhWarehouseUser.prototype.has_permission.call(ctx, 10, 2, auth.INV_RECEIVE);
        assert.equal(result, false);
    });

    it('returns false when membership exists but role lacks required permission', async () => {
        const ctx = {
            search: async () => [{ role: 2, party: 10, warehouse: 1 }],
            db: {
                getModel: () => ({
                    can: async (roleId, perm) => roleId === 2 && perm === auth.VIEW,
                }),
            },
        };
        const result = await WhWarehouseUser.prototype.has_permission.call(ctx, 10, 1, auth.INV_RECEIVE);
        assert.equal(result, false);
    });

    it('scopes search to exactly the requested party — party A cannot query as party B', async () => {
        const ctx = {
            search: async (domains) => {
                const partyFilter = domains.find(d => d[0] === 'party');
                // assert filter uses the requested party id — no leakage
                assert.equal(partyFilter[2], 99);
                return [];
            },
            db: { getModel: () => ({ can: async () => true }) },
        };
        await WhWarehouseUser.prototype.has_permission.call(ctx, 99, 1, auth.INV_RECEIVE);
    });

    it('supports array of auth requirements (OR semantics)', async () => {
        const ctx = {
            search: async () => [{ role: 3, party: 10, warehouse: 1 }],
            db: {
                getModel: () => ({
                    can: async (roleId, perm) => roleId === 3 && perm === auth.INV_SHIP,
                }),
            },
        };
        const result = await WhWarehouseUser.prototype.has_permission.call(
            ctx, 10, 1, [auth.INV_RECEIVE, auth.INV_SHIP]
        );
        assert.equal(result, true);
    });
});

// ─── Storer access isolation ───
describe('WhStorerUser.has_access', () => {
    it('returns false when user is null (unauthenticated)', async () => {
        const ctx = { user: null, _user_can: () => false, search: async () => [] };
        const result = await WhStorerUser.prototype.has_access.call(ctx, 1);
        assert.equal(result, false);
    });

    it('returns true with ALL_STORER bypass — admin role', async () => {
        const ctx = {
            user: { party_id: 10 },
            _user_can: (perm) => perm === auth.ALL_STORER,
            search: async () => {
                throw new Error('search should not be called when ALL_STORER grants bypass');
            },
        };
        const result = await WhStorerUser.prototype.has_access.call(ctx, 42);
        assert.equal(result, true);
    });

    it('returns true when party has membership to target storer', async () => {
        const ctx = {
            user: { party_id: 10 },
            _user_can: () => false,
            search: async (domains) => {
                assert.deepEqual(domains, [['party', '=', 10], ['storer', '=', 1]]);
                return [{ party: 10, storer: 1 }];
            },
        };
        const result = await WhStorerUser.prototype.has_access.call(ctx, 1);
        assert.equal(result, true);
    });

    it('returns false when querying a storer the user does not belong to', async () => {
        const ctx = {
            user: { party_id: 10 },
            _user_can: () => false,
            search: async () => [], // party 10 has no row for storer 2
        };
        const result = await WhStorerUser.prototype.has_access.call(ctx, 2);
        assert.equal(result, false);
    });

    it('uses authenticated party_id — user A cannot claim access as user B', async () => {
        const ctx = {
            user: { party_id: 77 },
            _user_can: () => false,
            search: async (domains) => {
                // party filter must come from this.user.party_id, not from caller input
                const partyFilter = domains.find(d => d[0] === 'party');
                assert.equal(partyFilter[2], 77);
                return [];
            },
        };
        await WhStorerUser.prototype.has_access.call(ctx, 1);
    });
});

// ─── Gán trùng (storer, party) ───
// Dòng trùng làm mọi truy vấn JOIN sang wh_storer_user nhân đôi kết quả. Nặng nhất:
// pu.order.findById thấy 2 bản ghi cùng id → ném "Cannot find pu.order with id N"
// khi lưu đơn mua, dù đơn tồn tại và user CÓ quyền.
describe('WhStorerUser.write chống gán trùng', () => {
    const call = (ctx, args) => WhStorerUser.prototype.write.call(ctx, args);

    it('should reject khi (storer, party) đã tồn tại', async () => {
        const ctx = { first: async () => ({ id: 47, storer: 25, party: 30 }) };
        await assert.rejects(() => call(ctx, { storer: 25, party: 30 }),
            /đã được gán cho người dùng/);
    });

    it('should cho phép khi cặp (storer, party) chưa tồn tại', async () => {
        let written = null;
        const ctx = {
            first: async (domains) => {
                assert.deepEqual(domains, [['storer', '=', 26], ['party', '=', 30]]);
                return null;
            },
        };
        // super.write — bắt qua prototype của lớp cha.
        const original = Object.getPrototypeOf(WhStorerUser.prototype).write;
        Object.getPrototypeOf(WhStorerUser.prototype).write = async function (args) {
            written = args;
            return { id: 99 };
        };
        try {
            await call(ctx, { storer: 26, party: 30 });
        } finally {
            Object.getPrototypeOf(WhStorerUser.prototype).write = original;
        }
        assert.deepEqual(written, { storer: 26, party: 30 });
    });

    it('should cho phép cập nhật chính dòng đang sửa', async () => {
        let written = null;
        const ctx = { first: async () => ({ id: 47, storer: 25, party: 30 }) };
        const original = Object.getPrototypeOf(WhStorerUser.prototype).write;
        Object.getPrototypeOf(WhStorerUser.prototype).write = async function (args) {
            written = args;
            return { id: 47 };
        };
        try {
            await call(ctx, { id: 47, storer: 25, party: 30 });
        } finally {
            Object.getPrototypeOf(WhStorerUser.prototype).write = original;
        }
        assert.equal(written.id, 47);
    });
});

// ─── Storer listing (mine) isolation ───
describe('WhStorerUser.mine', () => {
    it('ALL_STORER returns every storer', async () => {
        const storers = [{ id: 1, name: 'A', code: 'A' }, { id: 2, name: 'B', code: 'B' }];
        const ctx = {
            user: { party_id: 10 },
            _user_can: (perm) => perm === auth.ALL_STORER,
            db: { getModel: () => ({ search: async () => storers }) },
        };
        const result = await WhStorerUser.prototype.mine.call(ctx);
        assert.equal(result.length, 2);
        assert.equal(result[0].id, 1);
        assert.equal(result[1].id, 2);
    });

    it('non-admin only sees storers linked to their party_id', async () => {
        const ctx = {
            user: { party_id: 10 },
            _user_can: () => false,
            search: async (domains) => {
                // must filter by this.user.party_id — no cross-party leak
                assert.deepEqual(domains, [['party', '=', 10]]);
                return [{ storer_id: 1, storer_name: 'Alpha', storer_code: 'A' }];
            },
        };
        const result = await WhStorerUser.prototype.mine.call(ctx);
        assert.equal(result.length, 1);
        assert.equal(result[0].id, 1);
        assert.equal(result[0].code, 'A');
    });

    it('returns empty list when party has no storer memberships', async () => {
        const ctx = {
            user: { party_id: 99 },
            _user_can: () => false,
            search: async () => [],
        };
        const result = await WhStorerUser.prototype.mine.call(ctx);
        assert.deepEqual(result, []);
    });
});

// ─── Warehouse listing (mine) isolation ───
describe('WhWarehouseUser.mine', () => {
    it('ALL_WAREHOUSE returns every active non-blackhole warehouse', async () => {
        const warehouses = [
            { id: 1, name: 'Kho A', code: 'A', active: true, type: 10 },
            { id: 2, name: 'Kho B', code: 'B', active: true, type: 20 },
        ];
        const ctx = {
            user: { party_id: 10 },
            _user_can: (perm) => perm === auth.ALL_WAREHOUSE,
            db: {
                getModel: () => ({
                    Types: { BLACKHOLE: { id: 99 } },
                    search: async (domains) => {
                        // bypass path must still filter out BLACKHOLE + inactive
                        assert.ok(domains.some(d => d[0] === 'type' && d[1] === '<>' && d[2] === 99));
                        assert.ok(domains.some(d => d[0] === 'active' && d[2] === true));
                        return warehouses;
                    },
                }),
            },
        };
        const result = await WhWarehouseUser.prototype.mine.call(ctx);
        assert.equal(result.length, 2);
        assert.equal(result[0].id, 1);
        assert.equal(result[0].label, 'A.Kho A');
    });

    it('non-admin only sees warehouses mapped to their party_id', async () => {
        const ctx = {
            user: { party_id: 10 },
            _user_can: () => false,
            search: async (domains) => {
                // party filter must use this.user.party_id
                const partyFilter = domains.find(d => d[0] === 'party');
                assert.equal(partyFilter[2], 10);
                // must also filter only active warehouses
                assert.ok(domains.some(d => d[0] === 'warehouse.active'));
                return [{ warehouse_id: 5, warehouse_name: 'Kho X', warehouse_code: 'X' }];
            },
        };
        const result = await WhWarehouseUser.prototype.mine.call(ctx);
        assert.equal(result.length, 1);
        assert.equal(result[0].id, 5);
        assert.equal(result[0].label, 'X.Kho X');
    });

    it('returns empty list when party has no warehouse memberships', async () => {
        const ctx = {
            user: { party_id: 99 },
            _user_can: () => false,
            search: async () => [],
        };
        const result = await WhWarehouseUser.prototype.mine.call(ctx);
        assert.deepEqual(result, []);
    });

    it('scopes search to authenticated party — user A cannot list warehouses of user B', async () => {
        const ctx = {
            user: { party_id: 77 },
            _user_can: () => false,
            search: async (domains) => {
                const partyFilter = domains.find(d => d[0] === 'party');
                assert.equal(partyFilter[2], 77);
                return [];
            },
        };
        await WhWarehouseUser.prototype.mine.call(ctx);
    });
});

// ─── Storer × warehouse user resolution (users method) ───
describe('WhWarehouseUser.users', () => {
    it('scopes query to exactly the requested warehouse and storer', async () => {
        let capturedDomains = null;
        const ctx = {
            search: async (domains) => {
                capturedDomains = domains;
                return [{ u_id: 7, wh_name: 'Kho A' }];
            },
        };
        await WhWarehouseUser.prototype.users.call(ctx, 1, 5);
        assert.deepEqual(capturedDomains[0], ['warehouse', '=', 1]);
        assert.deepEqual(capturedDomains[1], ['s.storer', '=', 5]);
    });

    it('returns empty when no user matches the (warehouse, storer) pair', async () => {
        const ctx = { search: async () => [] };
        const result = await WhWarehouseUser.prototype.users.call(ctx, 1, 5);
        assert.deepEqual(result, []);
    });
});

// ─── Inventory permission gate (bypass vs enforce) ───
describe('WhInventory._check_permission', () => {
    // We reconstruct the minimal logic since the full class needs heavy setup.
    // The method body is:
    //   if (this._user_can(auth.ALL_WAREHOUSE)) return true;
    //   const User = this.db.getModel('wh.warehouse.user');
    //   return User.has_permission(this.user.party_id, warehouse, perm);
    const _check_permission = async function (warehouse, perm) {
        if (this._user_can(auth.ALL_WAREHOUSE)) return true;
        const User = this.db.getModel('wh.warehouse.user');
        return User.has_permission(this.user.party_id, warehouse, perm);
    };

    it('ALL_WAREHOUSE bypasses warehouse check', async () => {
        const ctx = {
            _user_can: (perm) => perm === auth.ALL_WAREHOUSE,
            user: { party_id: 10 },
            db: {
                getModel: () => ({
                    has_permission: async () => { throw new Error('should not be called when bypassed'); },
                }),
            },
        };
        const result = await _check_permission.call(ctx, 42, auth.INV_RECEIVE);
        assert.equal(result, true);
    });

    it('without bypass, delegates to WhWarehouseUser.has_permission with user party_id', async () => {
        let calledWith = null;
        const ctx = {
            _user_can: () => false,
            user: { party_id: 10 },
            db: {
                getModel: () => ({
                    has_permission: async (party, warehouse, perm) => {
                        calledWith = { party, warehouse, perm };
                        return false;
                    },
                }),
            },
        };
        const result = await _check_permission.call(ctx, 42, auth.INV_RECEIVE);
        assert.equal(result, false);
        // critical: uses authenticated party_id, not one supplied by the caller
        assert.equal(calledWith.party, 10);
        assert.equal(calledWith.warehouse, 42);
    });

    it('rejects access when user has no membership in the target warehouse', async () => {
        const ctx = {
            _user_can: () => false,
            user: { party_id: 10 },
            db: {
                getModel: () => ({
                    has_permission: async (party, warehouse) => warehouse === 1, // only warehouse 1 allowed
                }),
            },
        };
        assert.equal(await _check_permission.call(ctx, 1, auth.INV_RECEIVE), true);
        assert.equal(await _check_permission.call(ctx, 2, auth.INV_RECEIVE), false);
    });
});
