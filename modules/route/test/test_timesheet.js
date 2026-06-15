const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { hmToMin, formatHM, computeDayMetrics, daysInRange, isWeekend } = require('../lib/timesheet');
const RtTimesheet = require('../models/rt.timesheet');

const SHIFT = { start: '08:00', end: '17:00', workday_minutes: 480 };

describe('E-BE-8B · lib/timesheet', () => {
    it('hmToMin / formatHM', () => {
        assert.equal(hmToMin('08:30'), 510);
        assert.equal(formatHM(495), '8:15');
        assert.equal(formatHM(540), '9:00');
        assert.equal(formatHM(0), '0:00');
    });
    it('computeDayMetrics: trễ/sớm/giờ/công', () => {
        const m = computeDayMetrics([{ check_in_at: '2026-06-03T08:15:00+07:00', check_out_at: '2026-06-03T16:30:00+07:00', worked_minutes: 495 }], SHIFT);
        assert.equal(m.late_min, 15);
        assert.equal(m.early_min, 30);
        assert.equal(m.worked_min, 495);
        assert.equal(m.cong, 1.03);
    });
    it('đúng giờ → trễ/sớm = 0; gộp nhiều lượt trong ngày', () => {
        const m = computeDayMetrics([
            { check_in_at: '2026-06-03T08:00:00+07:00', check_out_at: '2026-06-03T12:00:00+07:00', worked_minutes: 240 },
            { check_in_at: '2026-06-03T13:00:00+07:00', check_out_at: '2026-06-03T17:00:00+07:00', worked_minutes: 240 },
        ], SHIFT);
        assert.equal(m.late_min, 0);
        assert.equal(m.early_min, 0);
        assert.equal(m.worked_min, 480);
        assert.equal(m.cong, 1);
    });
    it('không có dữ liệu → null', () => {
        assert.equal(computeDayMetrics([], SHIFT), null);
    });
    it('isWeekend + daysInRange', () => {
        assert.equal(isWeekend('2026-06-06'), true);  // T7
        assert.equal(isWeekend('2026-06-03'), false); // T4
        const ds = daysInRange('2026-06-01', '2026-06-03');
        assert.equal(ds.length, 3);
        assert.equal(ds[0].date, '2026-06-01');
    });
});

const logger = { info() {}, debug() {}, warn() {}, error() {} };
function makeTimesheet(fx) {
    const models = {
        'rt.shift': { search: async () => fx.shifts || [{ is_default: true, name: 'Ca HC', start_time: '08:00', end_time: '17:00', workday_minutes: 480 }] },
        'rt.attendance': { search: async () => fx.attendance || [] },
    };
    const db = { pool: {}, app: { logger, getContext: () => ({}) }, getModel: (n) => { if (!models[n]) throw new Error('no ' + n); return models[n]; } };
    const m = new RtTimesheet(db);
    m.context = { user: { id: 1, admin: true } };
    return m;
}

describe('E-BE-8B · rt.timesheet.report', () => {
    it('tổng hợp 1 NV × 2 ngày: cells + totals đúng', async () => {
        const m = makeTimesheet({
            attendance: [
                { saleman: 7, saleman_name: 'NV A', saleman_username: 'ASM_01', type: 'shift', check_in_at: '2026-06-02T08:15:00+07:00', check_out_at: '2026-06-02T16:30:00+07:00', worked_minutes: 495 },
                { saleman: 7, saleman_name: 'NV A', saleman_username: 'ASM_01', type: 'shift', check_in_at: '2026-06-03T08:00:00+07:00', check_out_at: '2026-06-03T17:00:00+07:00', worked_minutes: 540 },
            ],
        });
        const r = await m.report({ from_date: '2026-06-02', to_date: '2026-06-03' });
        assert.equal(r.days.length, 2);
        assert.equal(r.employees.length, 1);
        const e = r.employees[0];
        assert.equal(e.name, 'NV A');
        assert.equal(e.code, 'ASM_01'); // Mã NV = account.username
        assert.equal(e.cells['2026-06-02'].late_hm, '0:15');
        assert.equal(e.cells['2026-06-02'].worked_hm, '8:15');
        assert.equal(e.cells['2026-06-02'].cong, 1.03);
        assert.equal(e.cells['2026-06-03'].late_hm, ''); // đúng giờ → rỗng
        assert.equal(e.total.worked_hm, '17:15'); // 495+540=1035
        assert.equal(e.total.days_present, 2);
    });
    it('today_only lọc NV không chấm hôm nay → rỗng (dữ liệu cũ)', async () => {
        const m = makeTimesheet({
            attendance: [{ saleman: 7, saleman_name: 'NV A', type: 'shift', check_in_at: '2026-06-02T08:00:00+07:00', check_out_at: '2026-06-02T17:00:00+07:00', worked_minutes: 540 }],
        });
        const r = await m.report({ from_date: '2026-06-01', to_date: '2026-06-30', today_only: true });
        assert.equal(r.employees.length, 0);
    });
});
