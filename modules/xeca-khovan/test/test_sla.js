const {describe, it} = require('node:test');
const assert = require('node:assert/strict');
const sla = require('../lib/sla');
const calendar = require('../lib/calendar');

process.env.TZ = 'Asia/Ho_Chi_Minh';
const H = 3600 * 1000;
const rules = (req, at, hol) => sla.evaluate(req, new Date(at), hol).map(d => d.rule);

describe('Lịch làm việc (YCBS-01 D11, §9.2)', () => {
    it('should count only 07:00-19:00, Monday to Saturday', () => {
        assert.equal(calendar.workingMsBetween('2026-10-01T06:00:00+07:00', '2026-10-01T09:00:00+07:00'), 2 * H);
        assert.equal(calendar.workingMsBetween('2026-10-01T18:00:00+07:00', '2026-10-02T08:00:00+07:00'), 2 * H);
        assert.equal(calendar.workingMsBetween('2026-10-01T20:00:00+07:00', '2026-10-02T06:59:00+07:00'), 0);
        // Chủ nhật 25/10/2026 không tính.
        assert.equal(calendar.workingMsBetween('2026-10-24T18:00:00+07:00', '2026-10-26T08:00:00+07:00'), 2 * H);
    });

    it('should land 2 working hours after Saturday 18:00 on Monday 08:00, skipping holidays', () => {
        assert.equal(calendar.addWorkingMs('2026-10-24T18:00:00+07:00', 2 * H).toISOString(), new Date('2026-10-26T08:00:00+07:00').toISOString());
        const hol = new Set(['2026-10-26']);
        assert.equal(calendar.addWorkingMs('2026-10-24T18:00:00+07:00', 2 * H, hol).toISOString(), new Date('2026-10-27T08:00:00+07:00').toISOString());
        assert.equal(calendar.workingMsBetween('2026-10-26T07:00:00+07:00', '2026-10-26T19:00:00+07:00', hol), 0);
    });

    it('should return 0 when end is before start', () => {
        assert.equal(calendar.workingMsBetween('2026-10-02T08:00:00+07:00', '2026-10-01T08:00:00+07:00'), 0);
    });
});

describe('Quy tắc nhắc và cảnh báo (YCBS-01 §9.3)', () => {
    const base = {leg: 1, status: 'waiting_confirm', meta: {status_at: '2026-10-01T17:00:00+07:00'}};

    it('should remind at 2 working hours and alert XECA at 4 — hours after 19:00 do not count', () => {
        assert.deepEqual(rules(base, '2026-10-01T18:30:00+07:00'), []);
        assert.deepEqual(rules(base, '2026-10-01T23:00:00+07:00'), ['confirm_remind']);
        assert.deepEqual(rules(base, '2026-10-02T09:00:00+07:00'), ['confirm_remind', 'confirm_alert']);
        const alert = sla.evaluate(base, new Date('2026-10-02T09:00:00+07:00')).find(d => d.rule === 'confirm_alert');
        assert.deepEqual(alert.targets, ['hub', 'xeca']);
    });

    it('should give each rule a milestone tied to entering the status (sent once per milestone)', () => {
        const [a] = sla.evaluate(base, new Date('2026-10-01T23:00:00+07:00'));
        const [b] = sla.evaluate(base, new Date('2026-10-02T08:00:00+07:00'));
        assert.equal(a.milestone, b.milestone);
        const again = Object.assign({}, base, {meta: {status_at: '2026-10-03T08:00:00+07:00'}});
        assert.notEqual(sla.evaluate(again, new Date('2026-10-03T11:00:00+07:00'))[0].milestone, a.milestone);
    });

    it('should remind/alert XECA when the XECA driver is not assigned (b5)', () => {
        const req = {leg: 1, status: 'scheduled', meta: {status_at: '2026-10-01T08:00:00+07:00'}};
        assert.deepEqual(rules(req, '2026-10-01T10:00:00+07:00'), ['assign_remind']);
        assert.deepEqual(rules(req, '2026-10-01T12:00:00+07:00'), ['assign_remind', 'assign_alert']);
    });

    it('should alert XECA and BTCOM 15 minutes after the shipped report when no tờ khai is printed (b7)', () => {
        const req = {leg: 1, status: 'hn_accepted', shipped_at: '2026-10-01T08:00:00+07:00', shipped_report_no: 1, has_tokhai: false, meta: {}};
        assert.deepEqual(rules(req, '2026-10-01T08:14:00+07:00'), []);
        const [d] = sla.evaluate(req, new Date('2026-10-01T08:15:00+07:00'));
        assert.equal(d.rule, 'tokhai_15m');
        assert.deepEqual(d.targets, ['xeca', 'btcom']);
        assert.deepEqual(rules(Object.assign({}, req, {has_tokhai: true}), '2026-10-01T09:00:00+07:00'), []);
    });

    it('should alert 30 minutes past the pickup appointment (b8) and after 18 continuous hours in transit (b10)', () => {
        const ho = {leg: 1, status: 'awaiting_handover', pickup_time: '2026-10-01T22:00:00+07:00', meta: {status_at: '2026-10-01T21:00:00+07:00'}};
        assert.deepEqual(rules(ho, '2026-10-01T22:29:00+07:00'), []);
        assert.deepEqual(rules(ho, '2026-10-01T22:30:00+07:00'), ['handover_30m']);
        const transit = {leg: 1, status: 'in_transit', meta: {status_at: '2026-10-01T15:00:00+07:00'}};
        assert.deepEqual(rules(transit, '2026-10-02T08:59:00+07:00'), []);
        assert.deepEqual(rules(transit, '2026-10-02T09:00:00+07:00'), ['transit_18h']);
    });

    it('should remind 2 working days after completion without the 02 copies, and BTCOM 1 working day after a return', () => {
        const done = {leg: 2, status: 'completed', meta: {status_at: '2026-10-01T08:00:00+07:00'}};
        assert.deepEqual(rules(done, '2026-10-02T19:00:00+07:00'), []);
        assert.deepEqual(rules(done, '2026-10-03T08:00:00+07:00'), ['two_copies_2d']);
        const ret = {leg: 2, status: 'returned', meta: {status_at: '2026-10-01T08:00:00+07:00'}};
        assert.deepEqual(sla.evaluate(ret, new Date('2026-10-02T08:00:00+07:00')).map(d => d.targets), [['btcom', 'xeca']]);
    });

    it('should remind BTCOM daily (working hours) while stocked lines miss an expiry date', () => {
        const req = {leg: 1, status: 'closed', missing_expiry_lines: 2, meta: {}};
        const [d] = sla.evaluate(req, new Date('2026-10-01T09:00:00+07:00'));
        assert.equal(d.rule, 'missing_expiry_daily');
        assert.equal(d.milestone, 'day-2026-10-01');
        assert.deepEqual(rules(req, '2026-10-01T20:00:00+07:00'), [], 'ngoài giờ làm việc không nhắc');
        assert.deepEqual(rules(Object.assign({}, req, {missing_expiry_lines: 0}), '2026-10-01T09:00:00+07:00'), []);
    });

    it('should not apply the schedule rule to leg 2 confirmed', () => {
        const req = {leg: 2, status: 'confirmed', meta: {status_at: '2026-10-01T08:00:00+07:00'}};
        assert.deepEqual(rules(req, '2026-10-01T18:00:00+07:00'), []);
    });
});
