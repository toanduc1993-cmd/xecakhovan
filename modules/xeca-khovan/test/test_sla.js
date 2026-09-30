const {describe, it} = require('node:test');
const assert = require('node:assert/strict');
const sla = require('../lib/sla');

process.env.TZ = 'Asia/Ho_Chi_Minh';
const H = 3600 * 1000;

describe('SLA working hours', () => {
    it('should count only 07:00-19:00', () => {
        assert.equal(sla.workingMsBetween('2026-10-01T06:00:00+07:00', '2026-10-01T09:00:00+07:00'), 2 * H);
        assert.equal(sla.workingMsBetween('2026-10-01T18:00:00+07:00', '2026-10-02T08:00:00+07:00'), 2 * H);
        assert.equal(sla.workingMsBetween('2026-10-01T20:00:00+07:00', '2026-10-02T06:59:00+07:00'), 0);
    });

    it('should return 0 when end is before start', () => {
        assert.equal(sla.workingMsBetween('2026-10-02T08:00:00+07:00', '2026-10-01T08:00:00+07:00'), 0);
    });
});

describe('SLA evaluate', () => {
    const base = {leg: 1, status: 'waiting_confirm', meta: {status_at: '2026-10-01T17:00:00+07:00'}};

    it('should remind at 2 working hours and alert XECA at 4 — hours after 19:00 do not count', () => {
        assert.deepEqual(sla.evaluate(base, new Date('2026-10-01T18:30:00+07:00')), []);
        assert.deepEqual(sla.evaluate(base, new Date('2026-10-01T23:00:00+07:00')).map(d => d.rule), ['confirm_2h']);
        assert.deepEqual(sla.evaluate(base, new Date('2026-10-02T08:59:00+07:00')).map(d => d.rule), ['confirm_2h']);
        assert.deepEqual(sla.evaluate(base, new Date('2026-10-02T09:00:00+07:00')).map(d => d.rule), ['confirm_2h', 'confirm_4h']);
    });

    it('should start counting from 07:00 next day when request arrives after hours', () => {
        const late = {leg: 1, status: 'waiting_confirm', meta: {status_at: '2026-10-01T20:00:00+07:00'}};
        assert.deepEqual(sla.evaluate(late, new Date('2026-10-02T08:59:00+07:00')), []);
        assert.deepEqual(sla.evaluate(late, new Date('2026-10-02T09:00:00+07:00')).map(d => d.rule), ['confirm_2h']);
    });

    it('should not repeat a rule already sent for the same status', () => {
        const req = Object.assign({}, base, {meta: {status_at: base.meta.status_at, sla: {waiting_confirm: ['confirm_2h']}}});
        assert.deepEqual(sla.evaluate(req, new Date('2026-10-02T10:00:00+07:00')).map(d => d.rule), ['confirm_4h']);
    });

    it('should use wall-clock time for transit (18h) and handover (30m)', () => {
        const transit = {leg: 1, status: 'in_transit', meta: {status_at: '2026-10-01T15:00:00+07:00'}};
        assert.deepEqual(sla.evaluate(transit, new Date('2026-10-02T08:59:00+07:00')), []);
        assert.equal(sla.evaluate(transit, new Date('2026-10-02T09:00:00+07:00'))[0].rule, 'transit_18h');
        const ho = {leg: 1, status: 'awaiting_handover', meta: {status_at: '2026-10-01T22:00:00+07:00'}};
        assert.equal(sla.evaluate(ho, new Date('2026-10-01T22:31:00+07:00'))[0].rule, 'handover_30m');
    });

    it('should not apply schedule rule to leg 2 confirmed', () => {
        const req = {leg: 2, status: 'confirmed', meta: {status_at: '2026-10-01T08:00:00+07:00'}};
        assert.deepEqual(sla.evaluate(req, new Date('2026-10-01T18:00:00+07:00')), []);
    });
});
