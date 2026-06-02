const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const BtnetSaleman = require('../models/bt.saleman');

const logger = { warn() {}, debug() {}, info() {}, error() {} };
function makeSaleman(fx = {}) {
    const store = { rows: (fx.checkins || []).slice() };
    const models = {
        'bt.saleman.checkin': {
            first: async (d) => store.rows.find((r) => r.client_uuid === d[0][2]) || null,
            search: async () => store.rows,
            write: async (a) => { const rec = Object.assign({ id: store.rows.length + 1 }, a); store.rows.push(rec); return rec; },
        },
        'wh.customer': { search: async () => (fx.customer ? [fx.customer] : []) },
    };
    const db = {
        pool: {}, app: { logger },
        getModel: (n) => { if (!models[n]) throw new Error('no ' + n); return models[n]; },
    };
    const m = new BtnetSaleman(db);
    m.context = { user: { id: 7, username: 'sale7' } };
    m._store = store;
    return m;
}

describe('R-BE-1 · bt.saleman.checkin', () => {
    it('AC2: lưu đúng saleman_id, customer_id, lat/lng + tính distance_m (haversine)', async () => {
        const m = makeSaleman({ customer: { address_lat: 21.0376, address_lng: 105.7825 } });
        const r = await m.checkin({ customer_id: 115, lat: 21.0377, lng: 105.7826, accuracy: 12.5 });
        assert.equal(r.customer_id, 115);
        assert.ok(r.distance_m != null && r.distance_m <= 30, 'distance_m phải tính được và nhỏ');
        const saved = m._store.rows[0];
        assert.equal(saved.saleman_id, 7);
        assert.equal(saved.customer_id, 115);
        assert.equal(Number(saved.lat), 21.0377);
        assert.equal(saved.checkin_type, 'customer');
    });

    it('AC3: checkin_type=vnpost_xa khi chọn GĐ bưu điện xã', async () => {
        const m = makeSaleman({ customer: { address_lat: 21, address_lng: 105 } });
        await m.checkin({ customer_id: 200, lat: 21, lng: 105, checkin_type: 'vnpost_xa', note: 'GĐ BĐ xã Thanh Ba' });
        assert.equal(m._store.rows[0].checkin_type, 'vnpost_xa');
        assert.equal(m._store.rows[0].note, 'GĐ BĐ xã Thanh Ba');
    });

    it('checkin_type lạ → ép về customer', async () => {
        const m = makeSaleman({ customer: { address_lat: 21, address_lng: 105 } });
        await m.checkin({ customer_id: 1, lat: 21, lng: 105, checkin_type: 'hacker' });
        assert.equal(m._store.rows[0].checkin_type, 'customer');
    });

    it('idempotent theo client_uuid: gửi 2 lần → 1 bản ghi', async () => {
        const m = makeSaleman({ customer: { address_lat: 21, address_lng: 105 } });
        const r1 = await m.checkin({ customer_id: 1, lat: 21, lng: 105, client_uuid: 'ck-1' });
        const r2 = await m.checkin({ customer_id: 1, lat: 21, lng: 105, client_uuid: 'ck-1' });
        assert.equal(r1.id, r2.id);
        assert.equal(m._store.rows.length, 1);
    });

    it('thiếu customer_id / toạ độ → lỗi', async () => {
        const m = makeSaleman();
        await assert.rejects(() => m.checkin({ lat: 21, lng: 105 }), /customer_id/);
        await assert.rejects(() => m.checkin({ customer_id: 1 }), /toạ độ/);
    });

    it('distance null khi KH không có toạ độ — vẫn check-in được', async () => {
        const m = makeSaleman({ customer: { address_lat: null, address_lng: null } });
        const r = await m.checkin({ customer_id: 9, lat: 21, lng: 105 });
        assert.equal(r.distance_m, null);
        assert.equal(m._store.rows.length, 1);
    });

    it('checkin_history: trả gần nhất theo KH, default 5', async () => {
        const m = makeSaleman({ checkins: [{ id: 1, customer_id: 5, saleman_id: 7 }] });
        const h = await m.checkin_history({ customer_id: 5 });
        assert.ok(Array.isArray(h));
    });
});
