const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { normalizeVisitSteps, requiredStepsFor, normalizeDisplayPhotoTypes, normalizeAppliesTo, appliesToPosType, buildRules, requiredFromVisitSteps } = require('../lib/settings');
const RtVisit = require('../models/rt.visit');
const ctrl = require('../controller');

/** C2-2D — applies_to (both|btnet|vnpost) cho bước viếng thăm + loại ảnh; close() kiểm bước theo loại điểm. */
const logger = { info() {}, debug() {}, warn() {}, error() {} };
function baseDb(models = {}) {
    return {
        pool: {}, app: { logger, getContext: () => ({}) },
        getModel: (n) => { if (!models[n]) throw new Error('no ' + n); const mm = models[n]; if (!mm.columns) mm.columns = []; if (!mm.tableName) mm.tableName = n.replace(/\./g, '_'); return mm; },
    };
}

describe('2D · normalizeVisitSteps + applies_to', () => {
    it('thiếu/lạ → both; checkin/checkout ÉP both dù gửi khác; giữ btnet/vnpost hợp lệ', () => {
        const r = normalizeVisitSteps([
            { step: 'checkin', present: true, required: true, applies_to: 'vnpost' },
            { step: 'stock_check', present: true, required: true, applies_to: 'VNPOST' },
            { step: 'order', present: true, required: false, applies_to: 'xyz' },
            { step: 'checkout', present: true, required: true, applies_to: 'btnet' },
        ]);
        const by = Object.fromEntries(r.map((x) => [x.step, x]));
        assert.equal(by.checkin.applies_to, 'both');
        assert.equal(by.checkout.applies_to, 'both');
        assert.equal(by.stock_check.applies_to, 'vnpost');
        assert.equal(by.order.applies_to, 'both');
        assert.equal(by.display_photo.applies_to, 'both'); // bù step thiếu → both
        assert.ok(r.every((x) => 'applies_to' in x));
    });
    it('required_steps DẪN XUẤT giữ nguyên = present && required, KHÔNG lọc theo loại (App cũ dùng chung)', () => {
        const r = normalizeVisitSteps([{ step: 'stock_check', present: true, required: true, applies_to: 'vnpost' }]);
        assert.deepEqual(requiredFromVisitSteps(r), ['checkin', 'stock_check', 'checkout']);
    });
    it('normalizeAppliesTo / appliesToPosType', () => {
        assert.equal(normalizeAppliesTo(' BTNET '), 'btnet');
        assert.equal(normalizeAppliesTo(null), 'both');
        assert.equal(appliesToPosType({ applies_to: 'both' }, 'vnpost'), true);
        assert.equal(appliesToPosType({ applies_to: 'btnet' }, 'vnpost'), false);
        assert.equal(appliesToPosType({ applies_to: 'vnpost' }, 'xyz'), false); // pos_type lạ ⇒ btnet
        assert.equal(appliesToPosType({}, 'btnet'), true);
    });
});

describe('2D · requiredStepsFor(pos_type)', () => {
    const steps = normalizeVisitSteps([
        { step: 'checkin', present: true, required: true },
        { step: 'stock_check', present: true, required: true, applies_to: 'vnpost' },
        { step: 'display_photo', present: true, required: true, applies_to: 'btnet' },
        { step: 'note', present: true, required: true, applies_to: 'both' },
        { step: 'order', present: true, required: false, applies_to: 'vnpost' }, // không bắt buộc
        { step: 'checkout', present: true, required: true },
    ]);
    it('vnpost → checkin, stock_check, note, checkout (bỏ display_photo chỉ áp btnet)', () => {
        assert.deepEqual(requiredStepsFor(steps, 'vnpost'), ['checkin', 'stock_check', 'note', 'checkout']);
    });
    it('btnet → checkin, display_photo, note, checkout', () => {
        assert.deepEqual(requiredStepsFor(steps, 'btnet'), ['checkin', 'display_photo', 'note', 'checkout']);
    });
    it('chưa cấu hình (không visit_steps) → fallback required_steps chung (hành vi y cũ)', () => {
        assert.deepEqual(requiredStepsFor(null, 'vnpost', ['checkin', 'checkout']), ['checkin', 'checkout']);
        assert.deepEqual(requiredStepsFor([], 'btnet'), []);
    });
    it('mọi bước both → giống required_steps chung cho cả 2 loại', () => {
        const all = normalizeVisitSteps([{ step: 'stock_check', present: true, required: true }]);
        assert.deepEqual(requiredStepsFor(all, 'vnpost'), requiredFromVisitSteps(all));
        assert.deepEqual(requiredStepsFor(all, 'btnet'), requiredFromVisitSteps(all));
    });
});

describe('2D · display_photo_types + applies_to (buildRules + controller save)', () => {
    it('normalizeDisplayPhotoTypes: thiếu applies_to → both; bỏ phần tử không key; không mảng → []', () => {
        assert.deepEqual(normalizeDisplayPhotoTypes([{ key: 'a', label: 'A', required: true }, { key: '', label: 'x' }, null, { key: 'b', label: 'B', applies_to: 'vnpost' }]), [
            { key: 'a', label: 'A', required: true, applies_to: 'both' },
            { key: 'b', label: 'B', required: false, applies_to: 'vnpost' },
        ]);
        assert.deepEqual(normalizeDisplayPhotoTypes('x'), []);
    });
    it('buildRules: display_photo_types mặc định 4 loại đều both; cấu hình lạ → both', () => {
        const r = buildRules({});
        assert.equal(r.display_photo_types.length, 4);
        assert.ok(r.display_photo_types.every((t) => t.applies_to === 'both'));
        const r2 = buildRules({ 'route.display_photo_types': JSON.stringify([{ key: 'k', label: 'K', required: true, applies_to: 'VNPOST' }]) });
        assert.equal(r2.display_photo_types[0].applies_to, 'vnpost');
    });
    it('controller.display_photos_save ghi applies_to (lạ → both)', async () => {
        const writes = [];
        const req = { required: () => {}, baseUrl: '/admin/route', body: { types_json: JSON.stringify([{ key: 'a', label: 'A', required: true, applies_to: 'btnet' }, { key: 'b', label: 'B', applies_to: 'zzz' }]) },
            db: { getModel: () => ({ readStr: async () => '[]', write: async (a) => { writes.push(a); return a; } }) } };
        let err = null;
        await ctrl.display_photos_save(req, { redirect() {} }, (e) => { err = e; });
        assert.equal(err, null);
        assert.deepEqual(JSON.parse(writes[0]._value), [
            { key: 'a', label: 'A', required: true, applies_to: 'btnet' },
            { key: 'b', label: 'B', required: false, applies_to: 'both' },
        ]);
    });
    it('controller.visit_steps_save ghi applies_to; checkin/checkout luôn both', async () => {
        const writes = [];
        const req = { required: () => {}, baseUrl: '/admin/route', body: { steps_json: JSON.stringify([
            { step: 'checkin', present: true, required: true, applies_to: 'vnpost' },
            { step: 'stock_check', present: true, required: true, applies_to: 'vnpost' },
            { step: 'checkout', present: true, required: true },
        ]) }, db: { getModel: () => ({ readStr: async () => null, write: async (a) => { writes.push(a); return a; } }) } };
        await ctrl.visit_steps_save(req, { redirect() {} }, (e) => { throw e; });
        const saved = JSON.parse(writes.find((w) => w.id === 'route.visit_steps')._value);
        const by = Object.fromEntries(saved.map((x) => [x.step, x]));
        assert.equal(by.checkin.applies_to, 'both');
        assert.equal(by.stock_check.applies_to, 'vnpost');
    });
    it('controller.visit_steps (GET) render kèm applies_to + applies_to_options', async () => {
        let rendered = null;
        const req = { required: () => {}, baseUrl: '/admin/route', query: {}, db: { getModel: () => ({ readStr: async () => null }) } };
        await ctrl.visit_steps(req, { render: (v, d) => { rendered = d; } }, (e) => { throw e; });
        assert.ok(rendered.steps.every((s) => s.applies_to === 'both'));
        assert.deepEqual(rendered.applies_to_options, ['both', 'btnet', 'vnpost']);
    });
});

describe('2D · rt.visit.close kiểm bước bắt buộc THEO LOẠI điểm bán', () => {
    const STEPS_CFG = normalizeVisitSteps([
        { step: 'checkin', present: true, required: true },
        { step: 'stock_check', present: true, required: true, applies_to: 'vnpost' },
        { step: 'display_photo', present: true, required: true, applies_to: 'btnet' },
        { step: 'checkout', present: true, required: true },
    ]);
    function makeVisit({ saved = [], posType = null, extThrows = false } = {}) {
        const models = {
            'rt.visit.step': { search: async () => saved.map((s) => ({ step: s })) },
            'rt.customer.ext': { first: async () => { if (extThrows) throw new Error('down'); return posType ? { pos_type: posType } : null; } },
        };
        const m = new RtVisit(baseDb(models));
        m.context = { user: { id: 7 } };
        m.findById = async () => ({ id: 501, saleman: 7, customer: 15, checkin_at: '2026-06-01T02:00:00Z', checkin_photo: 'p.jpg' });
        m._rules = async () => ({ visit_steps: STEPS_CFG, required_steps: requiredFromVisitSteps(STEPS_CFG), min_minutes_at_point: 0, min_visit_enforce: 'warn' });
        m.write = async (a) => Object.assign({ id: 501 }, a);
        return m;
    }
    it('KH VNPOST: có checkin+stock_check+checkout (thiếu display_photo chỉ áp BTNET) → ĐÓNG ĐƯỢC', async () => {
        const m = makeVisit({ saved: ['checkin', 'stock_check', 'checkout'], posType: 'vnpost' });
        const r = await m.close({ visit: 501, at: '2026-06-01T02:30:00Z' });
        assert.equal(r.status, 2);
    });
    it('KH VNPOST thiếu stock_check (áp vnpost) → chặn, báo đúng bước', async () => {
        const m = makeVisit({ saved: ['checkin', 'display_photo', 'checkout'], posType: 'vnpost' });
        await assert.rejects(() => m.close({ visit: 501, at: '2026-06-01T02:30:00Z' }), /Thiếu bước bắt buộc: stock_check/);
    });
    it('KH BTNET (không ext / ext lỗi ⇒ btnet): đòi display_photo, KHÔNG đòi stock_check', async () => {
        const ok = makeVisit({ saved: ['checkin', 'display_photo', 'checkout'], posType: null });
        assert.equal((await ok.close({ visit: 501, at: '2026-06-01T02:30:00Z' })).status, 2);
        const bad = makeVisit({ saved: ['checkin', 'stock_check', 'checkout'], extThrows: true });
        await assert.rejects(() => bad.close({ visit: 501, at: '2026-06-01T02:30:00Z' }), /display_photo/);
    });
    it('rules cũ (chỉ required_steps, không visit_steps) → vẫn kiểm bước nghiệp vụ; checkin/checkout ngầm định đạt (77/78)', async () => {
        const m = makeVisit({ saved: ['checkin'], posType: 'vnpost' });
        m._rules = async () => ({ required_steps: ['checkin', 'stock_check', 'checkout'], min_minutes_at_point: 0 });
        await assert.rejects(() => m.close({ visit: 501, at: '2026-06-01T02:30:00Z' }), /Thiếu bước bắt buộc: stock_check$/);
        const ok = makeVisit({ saved: [], posType: 'vnpost' });
        ok._rules = async () => ({ required_steps: ['checkin', 'checkout'], min_minutes_at_point: 0 });
        assert.equal((await ok.close({ visit: 501, at: '2026-06-01T02:30:00Z' })).status, 2); // 78: không đòi step checkout
    });
});
