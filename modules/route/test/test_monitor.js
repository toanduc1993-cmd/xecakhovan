const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { detectIdle, detectOutOfZone, detectWrongRoute, detectNoCheckin } = require('../lib/alerts');
const RtTrack = require('../models/rt.track');

describe('E-BE-6 · lib/alerts', () => {
    it('detectIdle: đứng yên đủ lâu → idle', () => {
        const pts = [
            { lat: 21.0, lng: 105.0, at: '2026-06-01T01:00:00Z' },
            { lat: 21.00001, lng: 105.00001, at: '2026-06-01T01:40:00Z' },
        ];
        const r = detectIdle(pts, 30, 50);
        assert.equal(r.type, 'idle');
        assert.equal(r.info.minutes, 40);
    });
    it('detectIdle: di chuyển xa → null', () => {
        const pts = [
            { lat: 21.0, lng: 105.0, at: '2026-06-01T01:00:00Z' },
            { lat: 21.05, lng: 105.05, at: '2026-06-01T01:40:00Z' },
        ];
        assert.equal(detectIdle(pts, 30, 50), null);
    });
    it('detectOutOfZone: xa mọi điểm bán → out_of_zone', () => {
        const r = detectOutOfZone({ lat: 21.2, lng: 105.2 }, [{ lat: 21.0, lng: 105.0 }], 2000);
        assert.equal(r.type, 'out_of_zone');
    });
    it('detectOutOfZone: gần điểm bán → null', () => {
        assert.equal(detectOutOfZone({ lat: 21.0005, lng: 105.0005 }, [{ lat: 21.0, lng: 105.0 }], 2000), null);
    });
    it('detectWrongRoute / detectNoCheckin', () => {
        assert.deepEqual(detectWrongRoute([115, 999], [115]).info.customers, [999]);
        assert.equal(detectWrongRoute([115], [115, 116]), null);
        assert.equal(detectNoCheckin(5, 2, '2026-06-01T13:00:00', 12).type, 'no_checkin');
        assert.equal(detectNoCheckin(5, 2, '2026-06-01T09:00:00', 12), null); // chưa tới giờ (local)
        assert.equal(detectNoCheckin(5, 5, '2026-06-01T13:00:00', 12), null); // đã đủ
    });
});

const logger = { info() {}, debug() {}, warn() {}, error() {} };

describe('E-BE-6 · rt.track.push', () => {
    it('nhận batch điểm, gắn saleman, đếm accepted, enqueue job', async () => {
        const enq = [];
        const db = { pool: {}, app: { logger, getContext: () => ({}) }, getModel: () => { throw 0; }, queue: () => ({ add: (d) => enq.push(d) }) };
        const m = new RtTrack(db);
        m.context = { user: { id: 7 } };
        const writes = [];
        m.write = async (a) => { writes.push(a); return a; };
        const r = await m.push({ points: [{ lat: 21, lng: 105, at: '2026-06-01T01:00:00Z' }, { lat: 21.1, lng: 105.1 }, { lat: null, lng: null }] });
        assert.equal(r.accepted, 2); // điểm thiếu toạ độ bị bỏ
        assert.equal(writes[0].saleman, 7);
        assert.equal(enq.length, 1);
        assert.equal(enq[0].saleman, 7);
    });
});

describe('E-BE-6 · rt.track.analyze', () => {
    it('sinh alert idle + out_of_zone, ghi rt.alert', async () => {
        const alertWrites = [];
        const models = {
            'res.setting': { readInt: async () => 30 },
            'rt.alert': { write: async (a) => { alertWrites.push(a); return a; } },
            'rt.route.assignment': { search: async () => [{ route: 12 }] },
            'rt.route.line': { search: async () => [{ customer: 115 }] },
            'wh.customer': { search: async () => [{ id: 115, address_lat: 21.0, address_lng: 105.0 }] },
        };
        const db = { pool: {}, app: { logger, getContext: () => ({}) }, getModel: (n) => { if (!models[n]) throw new Error('no ' + n); const mm = models[n]; if (!mm.columns) mm.columns = []; if (!mm.tableName) mm.tableName = n.replace(/\./g, '_'); return mm; } };
        const m = new RtTrack(db);
        m.context = { user: { id: 7 } };
        // track: đứng yên xa điểm bán (21.0,105.0) → vừa idle vừa out_of_zone
        m.search = async () => ([
            { lat: 21.3, lng: 105.3, at: '2026-06-01T01:00:00Z' },
            { lat: 21.30001, lng: 105.30001, at: '2026-06-01T01:40:00Z' },
        ]);
        const alerts = await m.analyze({ saleman: 7 });
        const types = alerts.map((a) => a.type);
        assert.ok(types.includes('idle'));
        assert.ok(types.includes('out_of_zone'));
        assert.equal(alertWrites.length, alerts.length);
        assert.equal(alertWrites[0].saleman, 7);
    });
});
