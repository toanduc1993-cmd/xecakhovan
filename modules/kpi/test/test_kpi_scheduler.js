const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const scheduler = require('../scheduler');

/**
 * db tối giản cho run_daily: pool.query phục vụ open_periods (trả danh sách kỳ) và các truy vấn
 * của compute_period/lock; getModel trả stub theo tên. `state` gom lại những gì job đã làm.
 */
function makeDb({ periods, assignments, actuals }, state) {
    const actualByAssignment = {};
    for (const a of actuals || []) {
        actualByAssignment[a.assignment] = a;
    }
    return {
        app: { logger: { info() {}, error() {}, warn() {} } },
        pool: {
            query: async (q) => {
                state.queries.push(q);
                // open_periods: nhận diện qua bảng kpi_assignment + HAVING
                if (/FROM kpi_assignment a/.test(q.text)) {
                    return { rows: (periods || []).map((p) => ({ period: p })) };
                }
                return { rows: [{}] };
            },
        },
        getModel: (name) => {
            if (name === 'kpi.assignment') {
                return {
                    read: async (domains) => {
                        const period = domains.find((d) => d[0] === 'period')[2];
                        return (assignments || []).filter((a) => a.period === period)
                            .map((a) => Object.assign({ actual: actualByAssignment[a.id] || null }, a));
                    },
                    search: async (domains) => {
                        const period = domains.find((d) => d[0] === 'period')[2];
                        return (assignments || []).filter((a) => a.period === period).map((a) => ({ id: a.id }));
                    },
                };
            }
            if (name === 'kpi.definition') {
                return { search: async () => [{ id: 10, code: 'COMBO_KEY', source: 'auto' }] };
            }
            if (name === 'kpi.actual') {
                return {
                    first: async (domains) => actualByAssignment[domains[0][2]] || null,
                    write: async (args, opts) => { state.writes.push({ args, opts }); return args; },
                };
            }
            if (name === 'user') {
                return {
                    first: async () => ({ id: 7, username: 'nv1', party_id: 12 }),
                    search: async () => [{ id: 7, username: 'nv1', party_id: 12 }],
                };
            }
            if (name === 'res.setting') {
                return { readStr: async () => '' };
            }
            return { search: async () => [] };
        },
    };
}

describe('kpi scheduler · run_daily (job 2h sáng — tính sẵn kết quả + khoá kỳ qua mốc chốt)', () => {
    const ASSIGN = [{ id: 1, saleman: 7, period: '2026-07', kpi: 10, source: 'auto', meta: { combos: [{ product: 101, qty: 1 }] } }];

    it('kỳ CHƯA tới mốc chốt → tính (ghi kpi_actual source auto) nhưng KHÔNG khoá', async () => {
        const state = { queries: [], writes: [] };
        const db = makeDb({ periods: ['2026-07'], assignments: ASSIGN }, state);
        const out = await scheduler.run_daily(db, { now: new Date('2026-08-03T02:00:00') });
        assert.deepEqual(out.locked, []);
        assert.equal(out.periods.length, 1);
        // ghi thực đạt bằng system_compute (máy tính, không phải ghi đè tay)
        const computeWrites = state.writes.filter((w) => w.opts && w.opts.system_compute);
        assert.equal(computeWrites.length, 1);
        assert.equal(computeWrites[0].args.source_type, 'auto');
        // không có write nào chỉ set locked
        assert.ok(!state.writes.some((w) => w.args.locked === true));
    });

    it('kỳ ĐÃ QUA mốc chốt (0h ngày 6 tháng sau) → tính lần cuối RỒI khoá toàn kỳ', async () => {
        const state = { queries: [], writes: [] };
        const db = makeDb({ periods: ['2026-07'], assignments: ASSIGN }, state);
        const out = await scheduler.run_daily(db, { now: new Date('2026-08-06T02:00:00') });
        assert.deepEqual(out.locked, ['2026-07']);
        const lockWrites = state.writes.filter((w) => w.args.locked === true);
        assert.equal(lockWrites.length, 1); // khoá từng assignment của kỳ
    });

    it('đúng 0h ngày 6 chưa tới (đêm ngày 5) → chưa khoá', async () => {
        const state = { queries: [], writes: [] };
        const db = makeDb({ periods: ['2026-07'], assignments: ASSIGN }, state);
        const out = await scheduler.run_daily(db, { now: new Date('2026-08-05T02:00:00') });
        assert.deepEqual(out.locked, []);
    });

    it('open_periods chỉ lấy kỳ còn assignment CHƯA khoá (HAVING lọc ở SQL)', async () => {
        const state = { queries: [], writes: [] };
        const db = makeDb({ periods: [] }, state);
        const out = await scheduler.run_daily(db, { now: new Date('2026-08-06T02:00:00') });
        assert.deepEqual(out, { periods: [], locked: [] });
        assert.match(state.queries[0].text, /COALESCE\(t\.locked, false\) = false/);
        assert.match(state.queries[0].text, /a\.period >= \$1/);
    });

    it('dòng đã khoá/ghi đè: compute_period bỏ qua, không đạp số chốt', async () => {
        const state = { queries: [], writes: [] };
        const db = makeDb({
            periods: ['2026-07'],
            assignments: ASSIGN,
            actuals: [{ id: 50, assignment: 1, value: 9, locked: true }],
        }, state);
        await scheduler.run_daily(db, { now: new Date('2026-08-03T02:00:00') });
        assert.equal(state.writes.filter((w) => w.opts && w.opts.system_compute).length, 0);
    });

    it('resolve_cron: thiếu setting → mặc định 2h sáng hằng ngày', async () => {
        const cron = await scheduler.resolve_cron({ getModel: () => ({ readStr: async () => '' }) });
        assert.equal(cron, '0 2 * * *');
        const cron2 = await scheduler.resolve_cron({ getModel: () => ({ readStr: async () => '30 1 * * *' }) });
        assert.equal(cron2, '30 1 * * *');
    });
});
