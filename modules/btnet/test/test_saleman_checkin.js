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
        'res.setting': {
            readStr: async (id) => (id === 'route.checkin_photo_required' ? (fx.photoRequired === false ? 'false' : 'true') : null),
            readInt: async (id, def) => (id === 'route.checkin_photo_max_age_sec' ? (fx.maxAge || 180) : def),
        },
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

// ảnh mới chụp (hợp lệ) — photo_taken_at gần thời điểm check-in
function freshPhoto() {
    return { photo_id: 'rt/2026/06/abc.jpg', photo_taken_at: new Date().toISOString() };
}

describe('R-BE-1 · bt.saleman.checkin (D9: ảnh bắt buộc)', () => {
    it('AC2: lưu đúng saleman/customer/lat-lng + distance_m + photo_id', async () => {
        const m = makeSaleman({ customer: { address_lat: 21.0376, address_lng: 105.7825 } });
        const r = await m.checkin(Object.assign({ customer_id: 115, lat: 21.0377, lng: 105.7826, accuracy: 12.5 }, freshPhoto()));
        assert.equal(r.customer_id, 115);
        assert.ok(r.distance_m != null && r.distance_m <= 30);
        const saved = m._store.rows[0];
        assert.equal(saved.saleman_id, 7);
        assert.equal(saved.photo_id, 'rt/2026/06/abc.jpg');
        assert.ok(saved.photo_taken_at);
    });

    it('AC3: checkin_type=vnpost_xa', async () => {
        const m = makeSaleman({ customer: { address_lat: 21, address_lng: 105 } });
        await m.checkin(Object.assign({ customer_id: 200, lat: 21, lng: 105, checkin_type: 'vnpost_xa' }, freshPhoto()));
        assert.equal(m._store.rows[0].checkin_type, 'vnpost_xa');
    });

    it('D9: thiếu photo_id → từ chối', async () => {
        const m = makeSaleman({ customer: { address_lat: 21, address_lng: 105 } });
        await assert.rejects(() => m.checkin({ customer_id: 1, lat: 21, lng: 105 }), /Bắt buộc chụp ảnh/);
        assert.equal(m._store.rows.length, 0);
    });

    it('D9: thiếu photo_taken_at → từ chối', async () => {
        const m = makeSaleman({ customer: { address_lat: 21, address_lng: 105 } });
        await assert.rejects(() => m.checkin({ customer_id: 1, lat: 21, lng: 105, photo_id: 'p1' }), /thời điểm chụp/);
    });

    it('D9: ảnh quá cũ (>180s) → từ chối (chống ảnh chụp sẵn)', async () => {
        const m = makeSaleman({ customer: { address_lat: 21, address_lng: 105 } });
        const old = new Date(Date.now() - 10 * 60 * 1000).toISOString(); // 10 phút trước
        await assert.rejects(
            () => m.checkin({ customer_id: 1, lat: 21, lng: 105, photo_id: 'p1', photo_taken_at: old }),
            /quá cũ/
        );
        assert.equal(m._store.rows.length, 0);
    });

    it('D9: tắt yêu cầu ảnh (setting=false) → cho check-in không ảnh', async () => {
        const m = makeSaleman({ customer: { address_lat: 21, address_lng: 105 }, photoRequired: false });
        const r = await m.checkin({ customer_id: 1, lat: 21, lng: 105 });
        assert.ok(r.id);
        assert.equal(m._store.rows.length, 1);
    });

    it('idempotent theo client_uuid: gửi 2 lần → 1 bản ghi (replay bỏ qua kiểm ảnh)', async () => {
        const m = makeSaleman({ customer: { address_lat: 21, address_lng: 105 } });
        const p = freshPhoto();
        const r1 = await m.checkin(Object.assign({ customer_id: 1, lat: 21, lng: 105, client_uuid: 'ck-1' }, p));
        const r2 = await m.checkin({ customer_id: 1, lat: 21, lng: 105, client_uuid: 'ck-1' }); // replay không cần ảnh
        assert.equal(r1.id, r2.id);
        assert.equal(m._store.rows.length, 1);
    });

    it('thiếu customer_id / toạ độ → lỗi', async () => {
        const m = makeSaleman();
        await assert.rejects(() => m.checkin(Object.assign({ lat: 21, lng: 105 }, freshPhoto())), /customer_id/);
        await assert.rejects(() => m.checkin(Object.assign({ customer_id: 1 }, freshPhoto())), /toạ độ/);
    });

    it('checkin_history: trả gần nhất theo KH', async () => {
        const m = makeSaleman({ checkins: [{ id: 1, customer_id: 5, saleman_id: 7 }] });
        const h = await m.checkin_history({ customer_id: 5 });
        assert.ok(Array.isArray(h));
    });
});
