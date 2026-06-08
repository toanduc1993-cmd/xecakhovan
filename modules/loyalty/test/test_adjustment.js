const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const ledger = require('../lib/ledger');
const { REASONS, PAYMENT_STATUS } = require('../models/const');
const LoyaltyPointAdjustment = require('../models/loyalty.point.adjustment');

// Lấy giá trị so sánh từ domain [[field, op, value], ...]
function domainValue(domains, field) {
    const d = (domains || []).find(x => Array.isArray(x) && x[0] === field);
    return d ? d[2] : undefined;
}

/**
 * Mock DB cho model adjustment.
 *  - access: tập storer id mà user có quyền (has_access).
 *  - storers/customers/pointTypes: bảng tra cứu theo code/id.
 */
function makeDb({ access = [1], storers = {}, customers = {}, pointTypes = [] } = {}) {
    return {
        pool: {},
        app: { logger: { warn() {}, info() {}, error() {} } },
        getModel(name) {
            if (name === 'wh.storer.user') {
                return { has_access: async (id) => access.includes(id) };
            }
            if (name === 'wh.storer') {
                return { first: async (domains) => storers[domainValue(domains, 'code')] || undefined };
            }
            if (name === 'wh.customer') {
                return { first: async (domains) => customers[domainValue(domains, 'code')] || undefined };
            }
            if (name === 'loyalty.point.type') {
                return {
                    first: async (domains) => {
                        const id = domainValue(domains, 'id');
                        return pointTypes.find(p => p.id === id);
                    },
                    _search: async (domains) => {
                        const code = domainValue(domains, 'code');
                        return pointTypes.filter(p => p.code === code);
                    },
                };
            }
            return {};
        },
    };
}

function makeModel(db, user = { username: 'tester', party_id: 1 }) {
    const m = new LoyaltyPointAdjustment(db);
    m.context = { user };
    return m;
}

describe('[PointAdjustment] điều chỉnh thủ công', () => {
    let calls;
    let original;

    beforeEach(() => {
        calls = [];
        original = ledger.award_points;
        ledger.award_points = async (db, args) => {
            calls.push(args);
            return { id: 1, points: args.points, balance_after: args.points, member: 1, point_type: args.point_type };
        };
    });
    afterEach(() => { ledger.award_points = original; });

    it('should award points with reason manual_adjust when adjusting positively', async () => {
        const db = makeDb({ access: [1], pointTypes: [{ id: 7, code: 'PT', owner: 1 }] });
        const m = makeModel(db);
        const rs = await m.adjust({ owner: 1, customer: 2, point_type: 7, points: 50, note: 'thưởng' });
        assert.equal(rs.points, 50);
        assert.equal(calls.length, 1);
        assert.equal(calls[0].reason, REASONS.MANUAL_ADJUST);
        assert.equal(calls[0].payment_status, PAYMENT_STATUS.PAID);
        assert.equal(calls[0].matures_at, null);
        assert.equal(calls[0].meta.manual, true);
        assert.equal(calls[0].meta.note, 'thưởng');
        assert.equal(calls[0].meta.by, 'tester');
    });

    it('should pass negative points through to ledger for deduction', async () => {
        const db = makeDb({ access: [1], pointTypes: [{ id: 7, code: 'PT', owner: 1 }] });
        const m = makeModel(db);
        await m.adjust({ owner: 1, customer: 2, point_type: 7, points: -30 });
        assert.equal(calls[0].points, -30);
    });

    it('should reject when points is 0', async () => {
        const db = makeDb({ access: [1], pointTypes: [{ id: 7, code: 'PT', owner: 1 }] });
        const m = makeModel(db);
        await assert.rejects(
            () => m.adjust({ owner: 1, customer: 2, point_type: 7, points: 0 }),
            /khác 0/
        );
        assert.equal(calls.length, 0);
    });

    it('should reject when owner/customer/point_type missing', async () => {
        const db = makeDb();
        const m = makeModel(db);
        await assert.rejects(() => m.adjust({ owner: 1, customer: 2, points: 10 }), /Thiếu/);
    });

    it('should reject point_type belonging to a different owner', async () => {
        const db = makeDb({ access: [1], pointTypes: [{ id: 7, code: 'PT', owner: 99 }] });
        const m = makeModel(db);
        await assert.rejects(
            () => m.adjust({ owner: 1, customer: 2, point_type: 7, points: 10 }),
            /không thuộc chủ hàng/
        );
    });

    it('should allow a global point_type (owner null) for any owner', async () => {
        const db = makeDb({ access: [1], pointTypes: [{ id: 7, code: 'PT', owner: null }] });
        const m = makeModel(db);
        await m.adjust({ owner: 1, customer: 2, point_type: 7, points: 10 });
        assert.equal(calls.length, 1);
    });
});

describe('[PointAdjustment] tenant isolation', () => {
    let original;
    beforeEach(() => { original = ledger.award_points; ledger.award_points = async () => ({ id: 1 }); });
    afterEach(() => { ledger.award_points = original; });

    it('should NOT adjust points for an owner the user has no access to', async () => {
        // user chỉ có quyền storer 1, cố adjust storer 2
        const db = makeDb({ access: [1], pointTypes: [{ id: 7, code: 'PT', owner: 2 }] });
        const m = makeModel(db);
        await assert.rejects(
            () => m.adjust({ owner: 2, customer: 5, point_type: 7, points: 10 }),
            /Không có quyền với chủ hàng/
        );
    });
});

describe('[PointAdjustment] import', () => {
    let calls;
    let original;
    beforeEach(() => {
        calls = [];
        original = ledger.award_points;
        ledger.award_points = async (db, args) => { calls.push(args); return { id: 1, points: args.points }; };
    });
    afterEach(() => { ledger.award_points = original; });

    it('should resolve owner/customer/point_type by code and award', async () => {
        const db = makeDb({
            access: [10],
            storers: { S1: { id: 10, code: 'S1' } },
            customers: { C1: { id: 20, code: 'C1' } },
            pointTypes: [{ id: 30, code: 'PT', owner: 10 }],
        });
        const m = makeModel(db);
        await m._import({ owner_code: 'S1', customer_code: 'C1', point_type_code: 'PT', points: 15, note: 'import' });
        assert.equal(calls.length, 1);
        assert.equal(calls[0].owner, 10);
        assert.equal(calls[0].customer, 20);
        assert.equal(calls[0].point_type, 30);
        assert.equal(calls[0].points, 15);
        assert.equal(calls[0].reason, REASONS.MANUAL_ADJUST);
    });

    it('should prefer owner-scoped point_type over global when both share a code', async () => {
        const db = makeDb({
            access: [10],
            storers: { S1: { id: 10, code: 'S1' } },
            customers: { C1: { id: 20, code: 'C1' } },
            pointTypes: [{ id: 31, code: 'PT', owner: null }, { id: 30, code: 'PT', owner: 10 }],
        });
        const m = makeModel(db);
        await m._import({ owner_code: 'S1', customer_code: 'C1', point_type_code: 'PT', points: 5 });
        assert.equal(calls[0].point_type, 30);
    });

    it('should reject a row with an unknown customer code', async () => {
        const db = makeDb({
            access: [10],
            storers: { S1: { id: 10, code: 'S1' } },
            customers: {},
            pointTypes: [{ id: 30, code: 'PT', owner: 10 }],
        });
        const m = makeModel(db);
        await assert.rejects(
            () => m._import({ owner_code: 'S1', customer_code: 'NOPE', point_type_code: 'PT', points: 5 }),
            /Không tìm thấy khách hàng/
        );
        assert.equal(calls.length, 0);
    });

    it('should reject a row with an unknown owner code', async () => {
        const db = makeDb({ access: [10] });
        const m = makeModel(db);
        await assert.rejects(
            () => m._import({ owner_code: 'NOPE', customer_code: 'C1', point_type_code: 'PT', points: 5 }),
            /Không tìm thấy chủ hàng/
        );
    });
});

describe('[PointAdjustment] importable_fields', () => {
    it('should expose import columns without created_at/updated_at', () => {
        const m = makeModel(makeDb());
        const fields = m.importable_fields().map(f => f.field);
        assert.deepEqual(fields, ['owner_code', 'customer_code', 'point_type_code', 'points', 'note', 'expires_at']);
    });
});
