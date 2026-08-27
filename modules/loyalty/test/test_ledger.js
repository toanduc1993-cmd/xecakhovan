const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

/**
 * Since fefo_allocate is not exported, we test it indirectly through
 * a re-implementation of the pure logic, and test award_points through
 * a fully mocked DB layer.
 *
 * We extract the FEFO allocation logic into a testable form by mocking
 * the pg client with in-memory state.
 */

// ─── In-memory mock pg client ───
function createMockClient(txRows = []) {
    // txRows: [{id, remaining, matures_at, expires_at, ...}]
    const rows = txRows.map(r => ({
        id: r.id,
        owner: r.owner || 1,
        customer: r.customer || 1,
        member: r.member || 1,
        point_type: r.point_type || 1,
        points: r.points || r.remaining,
        remaining: r.remaining,
        balance_after: r.balance_after || 0,
        matures_at: r.matures_at || null,
        expires_at: r.expires_at || null,
        reason: r.reason || 'program_award',
    }));
    let nextId = Math.max(0, ...rows.map(r => r.id)) + 1;

    const client = {
        _rows: rows,
        _committed: false,
        _rolledback: false,
        _listeners: {},

        query: async (queryArg) => {
            // Handle both string and {text,values} forms
            const text = typeof queryArg === 'string' ? queryArg : queryArg.text;
            const values = typeof queryArg === 'string' ? [] : queryArg.values;
            const sql = text.replace(/\s+/g, ' ').trim();

            // BEGIN / COMMIT / ROLLBACK
            if (sql === 'BEGIN') return;
            if (sql === 'COMMIT') { client._committed = true; return; }
            if (sql === 'ROLLBACK') { client._rolledback = true; return; }

            // SELECT balance_after ... ORDER BY id DESC LIMIT 1 FOR UPDATE (lock query)
            if (sql.includes('balance_after') && sql.includes('ORDER BY id DESC LIMIT 1')) {
                const keyVal = values[0];
                const ptVal = values[1];
                const matching = rows.filter(r =>
                    (r.member === keyVal || r.customer === keyVal) && r.point_type === ptVal
                );
                if (matching.length === 0) return { rows: [] };
                const last = matching.reduce((a, b) => a.id > b.id ? a : b);
                return { rows: [{ balance_after: last.balance_after }] };
            }

            // SELECT COALESCE(SUM(remaining)...) AS available — balance check
            if (sql.includes('SUM(remaining)') && sql.includes('available')) {
                const keyVal = values[0];
                const ptVal = values[1];
                const now = new Date();
                const matching = rows.filter(r =>
                    (r.member === keyVal || r.customer === keyVal) &&
                    r.point_type === ptVal &&
                    r.remaining > 0 &&
                    (!r.matures_at || r.matures_at <= now) &&
                    (!r.expires_at || r.expires_at > now)
                );
                const sum = matching.reduce((s, r) => s + r.remaining, 0);
                return { rows: [{ available: sum }] };
            }

            // SELECT id, remaining ... WHERE id=$1 (source_tx lookup)
            if (sql.includes('WHERE id=$1') && sql.includes('remaining')) {
                const id = values[0];
                const row = rows.find(r => r.id === id && r.remaining > 0);
                return { rows: row ? [{ id: row.id, remaining: row.remaining }] : [] };
            }

            // SELECT id, remaining ... FEFO query (ordered by expires_at)
            if (sql.includes('remaining > 0') && sql.includes('ORDER BY expires_at')) {
                const keyVal = values[0];
                const ptVal = values[1];
                const excludeId = values[2]; // may be undefined
                const now = new Date();
                const matching = rows.filter(r =>
                    (r.member === keyVal || r.customer === keyVal) &&
                    r.point_type === ptVal &&
                    r.remaining > 0 &&
                    (!r.matures_at || r.matures_at <= now) &&
                    (!r.expires_at || r.expires_at > now) &&
                    r.id !== excludeId
                );
                // Sort: expires_at ASC NULLS LAST, id ASC
                matching.sort((a, b) => {
                    if (a.expires_at === null && b.expires_at === null) return a.id - b.id;
                    if (a.expires_at === null) return 1;
                    if (b.expires_at === null) return -1;
                    if (a.expires_at.getTime() === b.expires_at.getTime()) return a.id - b.id;
                    return a.expires_at.getTime() - b.expires_at.getTime();
                });
                return { rows: matching.map(r => ({ id: r.id, remaining: r.remaining })) };
            }

            // UPDATE ... SET remaining = remaining - $1
            if (sql.includes('UPDATE') && sql.includes('remaining = remaining - $1')) {
                const amount = values[0];
                const id = values[1];
                const row = rows.find(r => r.id === id);
                if (row) row.remaining -= amount;
                return;
            }

            // INSERT (from _write) — just track it
            return { id: nextId++, rows: [{ id: nextId - 1 }] };
        },

        emit: (event) => {
            if (client._listeners[event]) {
                client._listeners[event].forEach(fn => fn());
            }
        },
        on: (event, fn) => {
            client._listeners[event] = client._listeners[event] || [];
            client._listeners[event].push(fn);
        },
        release: () => {},
    };
    return client;
}

// pointKind: 'spend' (mặc định) = điểm tiêu dùng — có FEFO/remaining/expiry, có guard số dư âm.
//            'rank'            = điểm xét hạng — remaining NULL, không FEFO, cho phép số dư âm.
function createMockDb(client, txRows = [], pointKind = 'spend') {
    return {
        app: { logger: { warn: () => {}, info: () => {}, error: () => {} } },
        pool: { connect: async () => client },
        getModel: (name) => {
            if (name === 'loyalty.point.type') {
                return { findById: async () => ({ id: 1, owner: 1, kind: pointKind }) };
            }
            if (name === 'loyalty.member') {
                return {
                    ensure: async () => ({ id: 1, owner: 1 }),
                    first: async () => ({ id: 1, owner: 1 }),
                };
            }
            if (name === 'loyalty.point.transaction') {
                return {
                    tableName: 'loyalty_point_transaction',
                    _write: async (data, opts) => {
                        const id = client._rows.length + 100;
                        client._rows.push({
                            id,
                            ...data,
                        });
                        return { id };
                    },
                    available_balance: async () => {
                        const now = new Date();
                        return client._rows
                            .filter(r => r.remaining > 0 &&
                                (!r.matures_at || r.matures_at <= now) &&
                                (!r.expires_at || r.expires_at > now))
                            .reduce((s, r) => s + r.remaining, 0);
                    },
                    ytd_earned: async () => client._rows
                        .filter(r => r.points > 0)
                        .reduce((s, r) => s + r.points, 0),
                };
            }
            if (name === 'loyalty.tier') {
                return { _search: async () => [] };
            }
            if (name === 'loyalty.member.tier') {
                return { _search: async () => [], _write: async () => ({}) };
            }
            if (name === 'loyalty.tier.history') {
                return { _write: async () => ({}) };
            }
            return {};
        },
    };
}

const ledger = require('../lib/ledger');
const { REASONS } = require('../models/const');

// ─── Award Points ───
describe('ledger.award_points', () => {
    it('awards points and sets remaining', async () => {
        const client = createMockClient([]);
        const db = createMockDb(client);

        const result = await ledger.award_points(db, {
            owner: 1, customer: 1, point_type: 1,
            points: 10, reason: REASONS.PROGRAM_AWARD,
        });

        assert.equal(result.points, 10);
        assert.ok(result.id);
        assert.ok(client._committed);
    });

    it('returns null for zero points', async () => {
        const client = createMockClient([]);
        const db = createMockDb(client);

        const result = await ledger.award_points(db, {
            owner: 1, customer: 1, point_type: 1,
            points: 0, reason: REASONS.PROGRAM_AWARD,
        });

        assert.equal(result, null);
    });

    it('throws when insufficient balance for deduct', async () => {
        const client = createMockClient([
            { id: 1, member: 1, point_type: 1, remaining: 5, balance_after: 5, points: 5 },
        ]);
        const db = createMockDb(client, []);

        await assert.rejects(
            () => ledger.award_points(db, {
                owner: 1, customer: 1, point_type: 1,
                points: -10, reason: REASONS.REDEEM,
            }),
            { message: 'Số dư điểm không đủ' }
        );
        assert.ok(client._rolledback);
    });
});

// ─── FEFO Allocation ───
describe('FEFO allocation', () => {
    it('deducts from earliest-expiring TX first', async () => {
        const tomorrow = new Date(Date.now() + 86400000);
        const nextWeek = new Date(Date.now() + 7 * 86400000);

        const client = createMockClient([
            { id: 1, member: 1, point_type: 1, remaining: 10, balance_after: 10, expires_at: nextWeek },
            { id: 2, member: 1, point_type: 1, remaining: 10, balance_after: 20, expires_at: tomorrow },
        ]);
        const db = createMockDb(client);

        await ledger.award_points(db, {
            owner: 1, customer: 1, point_type: 1,
            points: -5, reason: REASONS.REDEEM,
        });

        // TX 2 expires sooner → should be deducted first
        const tx2 = client._rows.find(r => r.id === 2);
        assert.equal(tx2.remaining, 5, 'TX2 (expires tomorrow) should have 5 remaining');

        const tx1 = client._rows.find(r => r.id === 1);
        assert.equal(tx1.remaining, 10, 'TX1 (expires next week) should be untouched');
    });

    it('deducts from multiple TXs when needed', async () => {
        const tomorrow = new Date(Date.now() + 86400000);
        const nextWeek = new Date(Date.now() + 7 * 86400000);

        const client = createMockClient([
            { id: 1, member: 1, point_type: 1, remaining: 3, balance_after: 3, expires_at: tomorrow },
            { id: 2, member: 1, point_type: 1, remaining: 10, balance_after: 13, expires_at: nextWeek },
        ]);
        const db = createMockDb(client);

        await ledger.award_points(db, {
            owner: 1, customer: 1, point_type: 1,
            points: -7, reason: REASONS.REDEEM,
        });

        // TX1: 3 deducted (all of it), TX2: 4 deducted
        assert.equal(client._rows.find(r => r.id === 1).remaining, 0);
        assert.equal(client._rows.find(r => r.id === 2).remaining, 6);
    });

    it('null expires_at deducted last', async () => {
        const tomorrow = new Date(Date.now() + 86400000);

        const client = createMockClient([
            { id: 1, member: 1, point_type: 1, remaining: 10, balance_after: 10, expires_at: null },
            { id: 2, member: 1, point_type: 1, remaining: 10, balance_after: 20, expires_at: tomorrow },
        ]);
        const db = createMockDb(client);

        await ledger.award_points(db, {
            owner: 1, customer: 1, point_type: 1,
            points: -5, reason: REASONS.REDEEM,
        });

        // TX2 has expires_at → deducted first; TX1 (no expiry) last
        assert.equal(client._rows.find(r => r.id === 2).remaining, 5);
        assert.equal(client._rows.find(r => r.id === 1).remaining, 10);
    });

    it('source_tx is prioritized for return deduct', async () => {
        const nextWeek = new Date(Date.now() + 7 * 86400000);
        const tomorrow = new Date(Date.now() + 86400000);

        const client = createMockClient([
            { id: 1, member: 1, point_type: 1, remaining: 10, balance_after: 10, expires_at: tomorrow },
            { id: 2, member: 1, point_type: 1, remaining: 10, balance_after: 20, expires_at: nextWeek },
        ]);
        const db = createMockDb(client);

        // Return deduct targeting TX 2 (even though TX 1 expires sooner)
        await ledger.award_points(db, {
            owner: 1, customer: 1, point_type: 1,
            points: -5, reason: REASONS.RETURN_DEDUCT,
            source_tx: 2,
        });

        // TX2 deducted first despite expiring later (because it's the source)
        assert.equal(client._rows.find(r => r.id === 2).remaining, 5);
        assert.equal(client._rows.find(r => r.id === 1).remaining, 10);
    });

    it('source_tx overflow falls back to FEFO', async () => {
        const tomorrow = new Date(Date.now() + 86400000);
        const nextWeek = new Date(Date.now() + 7 * 86400000);

        const client = createMockClient([
            { id: 1, member: 1, point_type: 1, remaining: 3, balance_after: 3, expires_at: nextWeek },
            { id: 2, member: 1, point_type: 1, remaining: 10, balance_after: 13, expires_at: tomorrow },
        ]);
        const db = createMockDb(client);

        // Return deduct targeting TX 1 (only 3 remaining), need 7 total
        await ledger.award_points(db, {
            owner: 1, customer: 1, point_type: 1,
            points: -7, reason: REASONS.RETURN_DEDUCT,
            source_tx: 1,
        });

        // TX1: fully deducted (3), overflow 4 → TX2 via FEFO
        assert.equal(client._rows.find(r => r.id === 1).remaining, 0);
        assert.equal(client._rows.find(r => r.id === 2).remaining, 6);
    });

    it('skips immature TXs during deduction', async () => {
        const future = new Date(Date.now() + 86400000 * 30); // 30 days from now

        const client = createMockClient([
            { id: 1, member: 1, point_type: 1, remaining: 10, balance_after: 10, matures_at: future },
            { id: 2, member: 1, point_type: 1, remaining: 5, balance_after: 15 },
        ]);
        const db = createMockDb(client);

        await ledger.award_points(db, {
            owner: 1, customer: 1, point_type: 1,
            points: -3, reason: REASONS.REDEEM,
        });

        // TX1 is immature → skipped; TX2 deducted
        assert.equal(client._rows.find(r => r.id === 1).remaining, 10);
        assert.equal(client._rows.find(r => r.id === 2).remaining, 2);
    });
});

// ─── has_awarded ───
describe('ledger.has_awarded', () => {
    it('returns true when matching TX exists', async () => {
        const db = {
            getModel: () => ({
                _search: async () => [{ id: 1 }],
            }),
        };
        const result = await ledger.has_awarded(db, {
            program: 1, event_ref: 'test:1', point_type: 1,
        });
        assert.equal(result, true);
    });

    it('returns false when no existing TX', async () => {
        const db = {
            getModel: () => ({
                _search: async () => [],
            }),
        };
        const result = await ledger.has_awarded(db, {
            program: 1, event_ref: 'test:1',
        });
        assert.equal(result, false);
    });

    it('returns false when program or event_ref is missing', async () => {
        const db = { getModel: () => ({}) };
        assert.equal(await ledger.has_awarded(db, { program: null, event_ref: 'x' }), false);
        assert.equal(await ledger.has_awarded(db, { program: 1, event_ref: null }), false);
    });
});

// ─── Available balance insufficient (lines 62-63) ───
describe('ledger.award_points — available check', () => {
    it('throws when mature available points < deduction (balance_after still >= 0)', async () => {
        const future = new Date(Date.now() + 86400000 * 30);
        // id=1: 10 points but immature; id=2: 3 points mature
        // prevBalance = 13, balance_after = 13-8 = 5 >= 0 (first check passes)
        // available mature = 3 < 8 → throws lines 62-63
        const client = createMockClient([
            { id: 1, member: 1, point_type: 1, remaining: 10, balance_after: 10, matures_at: future },
            { id: 2, member: 1, point_type: 1, remaining: 3, balance_after: 13 },
        ]);
        const db = createMockDb(client);
        await assert.rejects(
            () => ledger.award_points(db, {
                owner: 1, customer: 1, point_type: 1,
                points: -8, reason: REASONS.REDEEM,
            }),
            { message: 'Số dư điểm không đủ' }
        );
        assert.ok(client._rolledback);
    });
});

// ─── recompute_tier — tier change paths (lines 212-234) ───
describe('ledger.recompute_tier — tier change', () => {
    // pointKind mặc định 'rank': recompute_tier chỉ duy trì hạng cho loại điểm XÉT HẠNG.
    function makeDbWithTier({ existingTier = null, newTierFound = null, hasTierHistory = true,
                              pointKind = 'rank' } = {}) {
        const client = createMockClient([]);
        let memberTierWritten = null;
        let tierHistoryWritten = null;

        const db = {
            app: { logger: { warn: () => {}, info: () => {}, error: () => {} } },
            pool: { connect: async () => client },
            getModel: (name) => {
                if (name === 'loyalty.point.type') return { findById: async () => ({ id: 1, owner: 1, kind: pointKind }) };
                if (name === 'loyalty.member') return { ensure: async () => ({ id: 1, owner: 1 }) };
                if (name === 'loyalty.point.transaction') {
                    return {
                        tableName: 'loyalty_point_transaction',
                        _write: async (data) => { client._rows.push({ id: 100, ...data }); return { id: 100 }; },
                        available_balance: async () => 500,
                        ytd_earned: async () => 500,
                    };
                }
                if (name === 'loyalty.tier') {
                    return { _search: async () => newTierFound ? [{ id: newTierFound }] : [] };
                }
                if (name === 'loyalty.member.tier') {
                    return {
                        _search: async () => existingTier !== undefined && existingTier !== 'none'
                            ? [{ id: 1, member: 1, tier: existingTier }]
                            : [],
                        _write: async (data) => { memberTierWritten = data; return {}; },
                    };
                }
                if (name === 'loyalty.tier.history') {
                    if (!hasTierHistory) throw new Error('no model');
                    return { _write: async (data) => { tierHistoryWritten = data; return {}; } };
                }
                return {};
            },
            _written: () => ({ memberTierWritten, tierHistoryWritten }),
        };
        return db;
    }

    it('updates member tier when existing tier differs from new tier', async () => {
        // existing tier=null, new tier=99 → tier changed → MemberTier._write + TierHistory._write
        const db = makeDbWithTier({ existingTier: null, newTierFound: 99 });
        await ledger.award_points(db, {
            owner: 1, customer: 1, point_type: 1,
            points: 100, reason: REASONS.PROGRAM_AWARD,
        });
        const { memberTierWritten, tierHistoryWritten } = db._written();
        assert.ok(memberTierWritten, 'member tier should be updated');
        assert.equal(memberTierWritten.tier, 99);
        assert.ok(tierHistoryWritten, 'tier history should be written');
        assert.equal(tierHistoryWritten.new_tier, 99);
        // Regression: changed_at (required, "Thời điểm thay đổi") phải được set,
        // nếu không validate() sẽ throw "Trường ... là bắt buộc".
        assert.ok(tierHistoryWritten.changed_at instanceof Date, 'changed_at must be set');
    });

    it('does not update when existing tier matches new tier', async () => {
        // existing tier=99, new tier=99 → no change
        const db = makeDbWithTier({ existingTier: 99, newTierFound: 99 });
        await ledger.award_points(db, {
            owner: 1, customer: 1, point_type: 1,
            points: 10, reason: REASONS.PROGRAM_AWARD,
        });
        const { memberTierWritten } = db._written();
        assert.equal(memberTierWritten, null, 'member tier should NOT be updated when unchanged');
    });

    it('creates tier history for new member when tier is assigned', async () => {
        // no existing member tier, new tier found → MemberTier._write + TierHistory._write
        const db = makeDbWithTier({ existingTier: 'none', newTierFound: 50 });
        await ledger.award_points(db, {
            owner: 1, customer: 1, point_type: 1,
            points: 50, reason: REASONS.PROGRAM_AWARD,
        });
        const { memberTierWritten, tierHistoryWritten } = db._written();
        assert.ok(memberTierWritten);
        assert.equal(memberTierWritten.tier, 50);
        assert.ok(tierHistoryWritten);
        assert.equal(tierHistoryWritten.old_tier, null);
        assert.equal(tierHistoryWritten.new_tier, 50);
    });

    it('skips tier history when model unavailable', async () => {
        const db = makeDbWithTier({ existingTier: 'none', newTierFound: 50, hasTierHistory: false });
        // Should not throw even if tier history model is absent
        await assert.doesNotReject(() => ledger.award_points(db, {
            owner: 1, customer: 1, point_type: 1,
            points: 10, reason: REASONS.PROGRAM_AWARD,
        }));
    });
});

// ─── count_awards_for_program (lines 254-262) ───
describe('ledger.count_awards_for_program', () => {
    it('returns count of distinct awards for program + member', async () => {
        const db = {
            getModel: () => ({
                tableName: 'loyalty_point_transaction',
                pool: { query: async () => ({ rows: [{ total: '5' }] }) },
            }),
        };
        assert.equal(await ledger.count_awards_for_program(db, { program: 1, member: 1 }), 5);
    });

    it('returns 0 when no awards found', async () => {
        const db = {
            getModel: () => ({
                tableName: 'loyalty_point_transaction',
                pool: { query: async () => ({ rows: [{ total: '0' }] }) },
            }),
        };
        assert.equal(await ledger.count_awards_for_program(db, { program: 1, member: 1 }), 0);
    });

    it('returns 0 when rows[0].total is undefined', async () => {
        const db = {
            getModel: () => ({
                tableName: 'loyalty_point_transaction',
                pool: { query: async () => ({ rows: [{}] }) },
            }),
        };
        assert.equal(await ledger.count_awards_for_program(db, { program: 1, member: 1 }), 0);
    });
});

// ─── Điểm XÉT HẠNG (kind='rank') — sổ cái SUM(points) thuần ───
//
// Bốn bất biến của loại rank, mỗi cái đóng một chuỗi hỏng im lặng:
//   1. matures_at/expires_at = NULL — thừa kế expires_days của chương trình sẽ làm dòng
//      điểm xét hạng "hết hạn" mà job expiry không dọn (nó bỏ qua loại rank).
//   2. remaining = NULL — bất biến tầng ghi để mọi câu quét `remaining > 0` tự bỏ qua.
//   3. Không check-available/FEFO khi trừ — điểm xét hạng không có khái niệm "khả dụng".
//   4. balance_after được phép âm — nhiều phiếu trả từng phần trên cùng một đơn cộng dồn
//      có thể vượt 100% dòng award gốc (ratio tính lại cho từng phiếu).
// Vỡ bất kỳ cái nào thì award_points throw → worker nuốt lỗi → khách giữ nguyên hạng của
// đơn đã trả, không lỗi, chỉ một dòng log.warn.
describe('ledger.award_points — điểm xét hạng (kind=rank)', () => {
    it('ép matures_at / expires_at / remaining = NULL dù caller truyền vào', async () => {
        const client = createMockClient([]);
        const db = createMockDb(client, [], 'rank');
        const soon = new Date(Date.now() + 86400000);

        await ledger.award_points(db, {
            owner: 1, customer: 1, point_type: 1,
            points: 100, reason: REASONS.PROGRAM_AWARD,
            matures_at: soon, expires_at: soon,
        });

        const written = client._rows[client._rows.length - 1];
        assert.equal(written.matures_at, null, 'điểm xét hạng không chờ chín');
        assert.equal(written.expires_at, null, 'điểm xét hạng không hết hạn');
        assert.equal(written.remaining, null, 'remaining phải NULL để mọi câu quét bỏ qua');
    });

    it('trừ điểm KHÔNG chạy check-available/FEFO — không throw dù remaining đã cạn', async () => {
        // Dòng award gốc có remaining = null (đúng hình dạng dòng rank): với loại tiêu dùng
        // thì đây là "số dư khả dụng = 0" và trừ điểm sẽ throw.
        const client = createMockClient([
            { id: 1, remaining: null, points: 100, balance_after: 100 },
        ]);
        const db = createMockDb(client, [], 'rank');

        const r = await ledger.award_points(db, {
            owner: 1, customer: 1, point_type: 1,
            points: -60, reason: REASONS.RETURN_DEDUCT, source_tx: 1,
        });
        assert.equal(r.points, -60);
        assert.equal(r.balance_after, 40);
    });

    it('cho phép balance_after âm — 2 phiếu trả 60% + 60% trên cùng một đơn', async () => {
        const client = createMockClient([
            { id: 1, remaining: null, points: 100, balance_after: 100 },
        ]);
        const db = createMockDb(client, [], 'rank');

        await ledger.award_points(db, {
            owner: 1, customer: 1, point_type: 1,
            points: -60, reason: REASONS.RETURN_DEDUCT,
        });
        const second = await ledger.award_points(db, {
            owner: 1, customer: 1, point_type: 1,
            points: -60, reason: REASONS.RETURN_DEDUCT,
        });

        assert.equal(second.balance_after, -20, 'tổng trừ 120% vẫn ghi được, không throw');
        assert.equal(client._rolledback, false, 'không được rollback');
    });

    it('loại TIÊU DÙNG vẫn giữ nguyên guard số dư âm', async () => {
        const client = createMockClient([
            { id: 1, remaining: 100, points: 100, balance_after: 100 },
        ]);
        const db = createMockDb(client, [], 'spend');
        await assert.rejects(
            () => ledger.award_points(db, {
                owner: 1, customer: 1, point_type: 1,
                points: -150, reason: REASONS.RETURN_DEDUCT,
            }),
            /Số dư điểm không đủ/,
        );
    });
});

describe('ledger.recompute_tier — chỉ loại xét hạng mới có hạng', () => {
    it('KHÔNG tạo dòng loyalty_member_tier cho loại điểm tiêu dùng', async () => {
        const client = createMockClient([]);
        let memberTierWritten = null;
        const db = {
            app: { logger: { warn: () => {}, info: () => {}, error: () => {} } },
            pool: { connect: async () => client },
            getModel: (name) => {
                if (name === 'loyalty.point.type') {
                    return { findById: async () => ({ id: 1, owner: 1, kind: 'spend' }) };
                }
                if (name === 'loyalty.member') return { ensure: async () => ({ id: 1, owner: 1 }) };
                if (name === 'loyalty.point.transaction') {
                    return {
                        tableName: 'loyalty_point_transaction',
                        _write: async (data) => { client._rows.push({ id: 100, ...data }); return { id: 100 }; },
                        ytd_earned: async () => 500,
                    };
                }
                if (name === 'loyalty.tier') return { _search: async () => [{ id: 99 }] };
                if (name === 'loyalty.member.tier') {
                    return {
                        _search: async () => [],
                        _write: async (d) => { memberTierWritten = d; return {}; },
                    };
                }
                return {};
            },
        };

        await ledger.award_points(db, {
            owner: 1, customer: 1, point_type: 1,
            points: 100, reason: REASONS.PROGRAM_AWARD,
        });
        assert.equal(memberTierWritten, null,
            'loại tiêu dùng không được sinh dòng hạng — nếu không mỗi member có 1 dòng rác');
    });
});

describe('ledger.count_awards_for_program — chương trình có nhiều dòng reward', () => {
    it('cắt hậu tố :<reward_id> để một sự kiện chỉ tính MỘT lần', async () => {
        // Sau khi tách điểm tiêu dùng / xét hạng, một chương trình có 2 dòng reward nên mỗi
        // đơn sinh 2 giao dịch: 'order:55:7' (điểm tiêu) và 'order:55:8' (điểm xét hạng).
        // Đếm thô theo event_ref sẽ ra 2 → max_awards_per_member bị chia đôi.
        let captured = null;
        const db = {
            getModel: () => ({
                tableName: 'loyalty_point_transaction',
                pool: {
                    query: async (q) => {
                        captured = q.text.replace(/\s+/g, ' ');
                        return { rows: [{ total: '1' }] };
                    },
                },
            }),
        };
        const n = await ledger.count_awards_for_program(db, { program: 1, member: 1 });
        assert.equal(n, 1);
        assert.match(captured, /regexp_replace\(event_ref, ':\[0-9\]\+\$', ''\)/,
            'phải cắt hậu tố reward_id trước khi COUNT DISTINCT');
        assert.doesNotMatch(captured, /sale_order/,
            'không dùng sale_order: trigger sinh nhật/kỷ niệm có sale_order NULL nên vẫn nhân đôi');
    });
});
