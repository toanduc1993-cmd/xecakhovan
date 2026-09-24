const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const RtVisit = require('../models/rt.visit');
const { normalizeVisitSteps, requiredFromVisitSteps } = require('../lib/settings');

/** 78 (24/09) — checkout CHÍNH LÀ close: không đòi step checkout; close tự ghi step checkout. */
const logger = { info() {}, debug() {}, warn() {}, error() {} };
const dom = (d, f, op) => ((d || []).filter(Array.isArray).find((x) => x[0] === f && (!op || x[1] === op)) || [])[2];
const STEPS_CFG = normalizeVisitSteps([
    { step: 'checkin', present: true, required: true },
    { step: 'stock_check', present: true, required: true },
    { step: 'checkout', present: true, required: true },
]);
const VISIT = { id: 501, saleman: 7, customer: 15, status: 1, checkin_at: '2026-09-24T02:00:00Z', checkin_photo: 'p1.jpg' };

function make(fx = {}) {
    fx.steps = fx.steps || [];
    const models = {
        'rt.visit.step': {
            first: async (d) => fx.steps.find((s) => s.visit === dom(d, 'visit', '=') && s.step === dom(d, 'step', '=')) || null,
            search: async (d) => fx.steps.filter((s) => s.visit === dom(d, 'visit', '=')),
            write: async (a) => { if (a.id) { Object.assign(fx.steps.find((s) => s.id === a.id), a); return a; } const rec = Object.assign({ id: fx.steps.length + 1 }, a); fx.steps.push(rec); return rec; },
        },
        'rt.customer.ext': { first: async () => null },
    };
    const db = { pool: {}, app: { logger, getContext: () => ({}) }, getModel: (n) => { if (!models[n]) throw new Error('no ' + n); const mm = models[n]; if (!mm.columns) mm.columns = []; if (!mm.tableName) mm.tableName = n.replace(/\./g, '_'); return mm; } };
    const m = new RtVisit(db);
    m.context = { user: { id: 7 } };
    m._rules = async () => ({ visit_steps: STEPS_CFG, required_steps: requiredFromVisitSteps(STEPS_CFG), min_minutes_at_point: 0, min_visit_enforce: 'warn' });
    m.write = async (a) => Object.assign({ id: a.id || 501 }, a);
    m.findById = async (id) => (id === 501 ? Object.assign({}, VISIT, fx.visit || {}) : null);
    m._fx = fx;
    return m;
}

describe('78 · close không đòi step checkout', () => {
    it('có stock_check, KHÔNG gửi save_step(checkout) → close ok DONE + tự ghi step checkout source=close', async () => {
        const m = make({ steps: [{ id: 1, visit: 501, step: 'checkin' }, { id: 2, visit: 501, step: 'stock_check' }] });
        const r = await m.close({ visit: 501, at: '2026-09-24T02:30:00Z' });
        assert.equal(r.status, 2);
        const co = m._fx.steps.filter((s) => s.step === 'checkout');
        assert.equal(co.length, 1);
        assert.deepEqual(JSON.parse(co[0].payload), { saved_at: '2026-09-24T02:30:00.000Z', source: 'close' });
    });
    it('thiếu stock_check → vẫn chặn, missing_steps chỉ [stock_check] (không còn checkout)', async () => {
        const m = make({ steps: [] });
        let err = null;
        try { await m.close({ visit: 501, at: '2026-09-24T02:30:00Z' }); } catch (e) { err = e; }
        assert.match(err.message, /^Thiếu bước bắt buộc: stock_check$/);
        assert.deepEqual(err.details.missing_steps, ['stock_check']);
        assert.equal(m._fx.steps.length, 0); // không ghi checkout khi chưa đóng
    });
    it('close rồi App gửi save_step(checkout) → ok, vẫn 1 bản ghi; ghi step lỗi không chặn close; store_closed giữ nguyên', async () => {
        const m = make({ steps: [{ id: 1, visit: 501, step: 'stock_check' }] });
        await m.close({ visit: 501, at: '2026-09-24T02:30:00Z' });
        assert.deepEqual(await m.save_step({ visit: 501, step: 'checkout', payload: { x: 1 } }), { ok: true });
        assert.equal(m._fx.steps.filter((s) => s.step === 'checkout').length, 1);
        const m2 = make({ steps: [{ id: 1, visit: 501, step: 'stock_check' }] });
        m2.db.getModel('rt.visit.step').write = async () => { throw new Error('down'); };
        assert.equal((await m2.close({ visit: 501, at: '2026-09-24T02:30:00Z' })).status, 2);
        const m3 = make({ steps: [] });
        assert.equal((await m3.close({ visit: 501, at: '2026-09-24T02:30:00Z', outcome: 'store_closed' })).outcome, 'store_closed');
    });
});
