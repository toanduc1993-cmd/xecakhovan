const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const BtnetSaleman = require('../models/bt.saleman');

const logger = { warn() {}, debug() {} };
function makeSaleman(fx = {}) {
    const att = {
        check_in: async (a) => ({ id: 88, shift_open: true, _arg: a }),
        check_out: async () => ({ id: 88, shift_open: false, worked_minutes: 480 }),
        leave: async () => ({ id: 90, status: 0 }),
        search: async () => fx.attRows || [],
    };
    const models = { 'rt.attendance': att };
    const db = {
        pool: {}, app: { logger, auth: { user_can: () => fx.canManage === true } },
        getModel: (n) => { if (!models[n]) throw new Error('no ' + n); const mm = models[n]; if (!mm.columns) mm.columns = []; if (!mm.tableName) mm.tableName = n.replace(/\./g, '_'); return mm; },
    };
    const m = new BtnetSaleman(db);
    m.context = { user: { id: 7, username: 'sale7', admin: fx.admin === true } };
    return m;
}

describe('R-BE-7 · alias bt.saleman/attendance_* → rt.attendance', () => {
    it('attendance_check_in delegate đúng', async () => {
        const m = makeSaleman();
        const r = await m.attendance_check_in({ client_uuid: 'a1', lat: 21, lng: 105 });
        assert.equal(r.id, 88);
        assert.equal(r.shift_open, true);
        assert.equal(r._arg.client_uuid, 'a1');
    });
    it('attendance_check_out + leave delegate', async () => {
        const m = makeSaleman();
        assert.equal((await m.attendance_check_out({})).worked_minutes, 480);
        assert.equal((await m.attendance_leave({})).status, 0);
    });
});

describe('R-BE-7 · bt.saleman/timesheet (ASM)', () => {
    it('tổng hợp shifts/worked_minutes/leave theo nhân viên', async () => {
        const m = makeSaleman({
            admin: true,
            attRows: [
                { saleman: 7, type: 'shift', worked_minutes: 480 },
                { saleman: 7, type: 'shift', worked_minutes: 420 },
                { saleman: 7, type: 'leave' },
                { saleman: 8, type: 'shift', worked_minutes: 300 },
            ],
        });
        const r = await m.timesheet({ start_date: '2026-06-01', end_date: '2026-06-30' });
        const s7 = r.find((x) => x.saleman === 7);
        assert.equal(s7.shifts, 2);
        assert.equal(s7.total_worked_minutes, 900);
        assert.equal(s7.leave_days, 1);
        assert.ok(r.find((x) => x.saleman === 8));
    });
    it('CVKD thường xem chấm công CVKD khác → chặn', async () => {
        const m = makeSaleman({ canManage: false });
        await assert.rejects(() => m.timesheet({ saleman_id: 99 }), /Không có quyền/);
    });
    it('CVKD thường không truyền saleman_id → chỉ của mình (không lỗi)', async () => {
        const m = makeSaleman({ canManage: false, attRows: [{ saleman: 7, type: 'shift', worked_minutes: 100 }] });
        const r = await m.timesheet({});
        assert.equal(r[0].saleman, 7);
    });
});
