const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const RtVisit = require('../models/rt.visit');
const { normalizeVisitSteps, requiredFromVisitSteps } = require('../lib/settings');

/** 77 (11/09) — open tự ghi step checkin; save_step idempotent; close coi checkin đạt khi lượt mở hợp lệ; lỗi máy-đọc. */
const logger = { info() {}, debug() {}, warn() {}, error() {} };
const dom = (d, f, op) => ((d || []).filter(Array.isArray).find((x) => x[0] === f && (!op || x[1] === op)) || [])[2];
const STEPS_CFG = normalizeVisitSteps([
    { step: 'checkin', present: true, required: true },
    { step: 'stock_check', present: true, required: true },
    { step: 'checkout', present: true, required: true },
]);

function make(fx = {}) {
    fx.steps = fx.steps || []; // rt_visit_step trong DB (mock)
    fx.visitWrites = [];
    const models = {
        'rt.visit.step': {
            first: async (d) => fx.steps.find((s) => s.visit === dom(d, 'visit', '=') && s.step === dom(d, 'step', '=')) || null,
            search: async (d) => fx.steps.filter((s) => s.visit === dom(d, 'visit', '=')),
            write: async (a) => { if (a.id) { Object.assign(fx.steps.find((s) => s.id === a.id), a); return a; } const rec = Object.assign({ id: fx.steps.length + 1 }, a); fx.steps.push(rec); return rec; },
        },
        'rt.customer.ext': { first: async () => null },
        'wh.customer': { findById: async () => ({ id: 15, name: 'KH' }) },
        'res.setting': { readStr: async () => null },
    };
    const db = { pool: {}, app: { logger, getContext: () => ({}) }, getModel: (n) => { if (!models[n]) throw new Error('no ' + n); const mm = models[n]; if (!mm.columns) mm.columns = []; if (!mm.tableName) mm.tableName = n.replace(/\./g, '_'); return mm; } };
    const m = new RtVisit(db);
    m.context = { user: { id: 7 } };
    m._rules = async () => ({ visit_steps: STEPS_CFG, required_steps: requiredFromVisitSteps(STEPS_CFG), checkin_radius_unlimited: true, checkin_photo_required: false, visit_stale_hours: 0, min_minutes_at_point: 0, min_visit_enforce: 'warn' });
    m._by_uuid = async (u) => fx.byUuid && fx.byUuid[u] ? fx.byUuid[u] : null;
    m.search = async () => []; // không có lượt đang mở
    m._customer_latlng = async () => ({ lat: null, lng: null });
    m._bridge_checkin = async () => null;
    m._reverse_checkin_address = async () => null;
    m.write = async (a) => { fx.visitWrites.push(a); return Object.assign({ id: a.id || 501 }, a); };
    m.findById = async (id) => fx.visit && fx.visit.id === id ? fx.visit : null;
    m._fx = fx;
    return m;
}
const OPEN = { client_uuid: 'u1', customer: 15, lat: 21, lng: 105, at: '2026-09-11T02:00:00Z', photo_id: 'p1.jpg', photo_taken_at: '2026-09-11T01:59:00Z' };

describe('77 · open tự ghi step checkin', () => {
    it('open thành công → 1 step checkin (payload saved_at/source=open, photos=[photo_id]); retry cùng client_uuid → không thêm', async () => {
        const m = make();
        const r = await m.open(OPEN);
        assert.equal(r.status, 1);
        assert.equal(m._fx.steps.length, 1);
        const st = m._fx.steps[0];
        assert.deepEqual([st.visit, st.step, JSON.parse(st.photos)], [501, 'checkin', ['p1.jpg']]);
        assert.deepEqual(JSON.parse(st.payload), { saved_at: '2026-09-11T02:00:00.000Z', source: 'open' });
        m._fx.byUuid = { u1: { id: 501, status: 1, checkin_distance_m: null } };
        await m.open(OPEN);
        assert.equal(m._fx.steps.length, 1);
    });
    it('ghi step lỗi (DB down) → open VẪN thành công (best-effort)', async () => {
        const m = make();
        m.db.getModel('rt.visit.step').write = async () => { throw new Error('down'); };
        const r = await m.open(OPEN);
        assert.equal(r.id, 501);
    });
});

describe('77 · save_step idempotent theo (visit, step)', () => {
    it('gọi save_step(checkin) 2 lần → 1 bản ghi, ok cả 2, lần 2 cập nhật payload; mọi step như nhau', async () => {
        const m = make();
        assert.deepEqual(await m.save_step({ visit: 501, step: 'checkin', payload: { a: 1 } }), { ok: true });
        assert.deepEqual(await m.save_step({ visit: 501, step: 'checkin', payload: { a: 2 }, photo_ids: ['x'] }), { ok: true });
        assert.equal(m._fx.steps.length, 1);
        assert.deepEqual(JSON.parse(m._fx.steps[0].payload), { a: 2 });
        await m.save_step({ visit: 501, step: 'stock_check', payload: { items: [] } });
        await m.save_step({ visit: 501, step: 'stock_check', payload: { items: [] } });
        assert.equal(m._fx.steps.length, 2);
    });
    it('open rồi App gửi save_step(checkin) như cũ → vẫn 1 bản ghi (upsert bản open đã ghi)', async () => {
        const m = make();
        await m.open(OPEN);
        await m.save_step({ visit: 501, step: 'checkin', payload: {}, photo_ids: ['p1.jpg'] });
        assert.equal(m._fx.steps.filter((s) => s.step === 'checkin').length, 1);
    });
});

describe('77 · close — checkin coi là đạt khi lượt mở hợp lệ; lỗi máy-đọc', () => {
    const VISIT = { id: 501, saleman: 7, customer: 15, status: 1, checkin_at: '2026-09-11T02:00:00Z', checkin_photo: 'p1.jpg' };
    it('DoD 1: open → (không save_step checkin) → save_step(stock_check, checkout) → close ⇒ ok status 2', async () => {
        const m = make({ visit: VISIT });
        await m.open(OPEN);
        await m.save_step({ visit: 501, step: 'stock_check', payload: {} });
        await m.save_step({ visit: 501, step: 'checkout', payload: {} });
        const r = await m.close({ visit: 501, at: '2026-09-11T02:30:00Z' });
        assert.equal(r.status, 2);
    });
    it('DoD 2: lượt mở TRƯỚC deploy (không có step checkin), đủ bước còn lại → close ok', async () => {
        const m = make({ visit: VISIT, steps: [{ id: 1, visit: 501, step: 'stock_check' }, { id: 2, visit: 501, step: 'checkout' }] });
        assert.equal((await m.close({ visit: 501, at: '2026-09-11T02:30:00Z' })).status, 2);
        // chỉ có checkin_at (không ảnh) cũng coi là đã mở hợp lệ
        const m2 = make({ visit: Object.assign({}, VISIT, { checkin_photo: null }), steps: [{ id: 1, visit: 501, step: 'stock_check' }, { id: 2, visit: 501, step: 'checkout' }] });
        assert.equal((await m2.close({ visit: 501, at: '2026-09-11T02:30:00Z' })).status, 2);
    });
    it('thiếu bước khác → message cũ + details {error_code:missing_steps, missing_steps:[…]}; store_closed vẫn bỏ qua', async () => {
        const m = make({ visit: VISIT, steps: [{ id: 1, visit: 501, step: 'checkout' }] });
        let err = null;
        try { await m.close({ visit: 501, at: '2026-09-11T02:30:00Z' }); } catch (e) { err = e; }
        assert.match(err.message, /^Thiếu bước bắt buộc: stock_check$/);
        assert.deepEqual(err.details, { error_code: 'missing_steps', missing_steps: ['stock_check'] });
        const m2 = make({ visit: VISIT, steps: [] });
        assert.equal((await m2.close({ visit: 501, at: '2026-09-11T02:30:00Z', outcome: 'store_closed' })).outcome, 'store_closed');
    });
});
