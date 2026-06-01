const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { aggregateAttendance, aggregateVisits, summarizeSales } = require('../lib/reports');
const RtReport = require('../models/rt.report');

describe('E-BE-9 · lib/reports', () => {
    it('aggregateAttendance: ca + phút làm + ngày nghỉ', () => {
        const r = aggregateAttendance([
            { saleman: 7, type: 'shift', worked_minutes: 480 },
            { saleman: 7, type: 'shift', worked_minutes: 420 },
            { saleman: 7, type: 'leave' },
            { saleman: 8, type: 'shift', check_in_at: '2026-06-01T01:00:00Z', check_out_at: '2026-06-01T09:00:00Z' },
        ]);
        const s7 = r.find((x) => x.saleman === 7);
        assert.equal(s7.shifts, 2);
        assert.equal(s7.total_worked_minutes, 900);
        assert.equal(s7.leave_days, 1);
        const s8 = r.find((x) => x.saleman === 8);
        assert.equal(s8.total_worked_minutes, 480); // tính từ in/out khi thiếu worked_minutes
    });
    it('aggregateVisits: done + avg_minutes', () => {
        const r = aggregateVisits([
            { saleman: 7, status: 2, duration_minutes: 10 },
            { saleman: 7, status: 2, duration_minutes: 20 },
            { saleman: 7, status: 1, duration_minutes: 0 },
        ]);
        assert.equal(r[0].visits, 3);
        assert.equal(r[0].done, 2);
        assert.equal(r[0].avg_minutes, 15);
    });
    it('summarizeSales: gom theo created_by', () => {
        const r = summarizeSales([{ created_by: 's7', total_cost: 1000 }, { created_by: 's7', total_cost: 500 }, { created_by: 's8', total_cost: 200 }]);
        assert.equal(r.find((x) => x.saleman === 's7').revenue, 1500);
        assert.equal(r.find((x) => x.saleman === 's7').orders, 2);
    });
});

const logger = { info() {}, debug() {}, warn() {}, error() {} };
function makeReport(models) {
    const db = { pool: {}, app: { logger, getContext: () => ({}) }, getModel: (n) => { if (!models[n]) throw new Error('no ' + n); const mm = models[n]; if (!mm.columns) mm.columns = []; if (!mm.tableName) mm.tableName = n.replace(/\./g, '_'); return mm; } };
    const m = new RtReport(db);
    m.context = { user: { id: 7 } };
    return m;
}

describe('E-BE-9 · rt.report methods', () => {
    it('attendance gom dữ liệu rt.attendance theo kỳ', async () => {
        const m = makeReport({ 'rt.attendance': { search: async () => [{ saleman: 7, type: 'shift', worked_minutes: 480 }] } });
        const r = await m.attendance({ from: '2026-06-01', to: '2026-06-30' });
        assert.equal(r[0].shifts, 1);
    });
    it('visits gom dữ liệu rt.visit', async () => {
        const m = makeReport({ 'rt.visit': { search: async () => [{ saleman: 7, status: 2, duration_minutes: 12 }] } });
        const r = await m.visits({});
        assert.equal(r[0].done, 1);
    });
    it('sales soft-fail khi thiếu sale.order → []', async () => {
        const m = makeReport({});
        const r = await m.sales({});
        assert.deepEqual(r, []);
    });
    it('stock trả rỗng GĐ1', async () => {
        const m = makeReport({});
        assert.deepEqual(await m.stock(), []);
    });
});
