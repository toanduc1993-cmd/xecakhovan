const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const ctrl = require('../controller');
const RtVisit = require('../models/rt.visit');

const logger = { info() {}, debug() {}, warn() {}, error() {} };
function baseDb(models = {}) {
    return {
        pool: {}, app: { logger, getContext: () => ({}) },
        log: async () => {}, publish: () => {},
        getModel: (n) => { if (!models[n]) throw new Error('no ' + n); const mm = models[n]; if (!mm.columns) mm.columns = []; if (!mm.tableName) mm.tableName = n.replace(/\./g, '_'); return mm; },
    };
}

// ---- #8 · controller.audit: giờ VN ----
describe('#8 · controller.audit created_at_vi (UTC+7)', () => {
    it('map created_at → created_at_vi định dạng DD/MM/YYYY HH:mm:ss', async () => {
        const logs = [{ created_at: '2026-06-17T00:30:00Z', username: 'admin', action: 'X', category: 'route' }];
        const req = { required: () => {}, db: { getModel: () => ({ search: async () => logs }) } };
        let rendered = null;
        const res = { render: (view, data) => { rendered = { view, data }; } };
        await ctrl.audit(req, res, () => {});
        assert.equal(rendered.view, 'route:audit');
        assert.equal(rendered.data.logs[0].created_at_vi, '17/06/2026 07:30:00');
    });
});

// ---- #12A · controller.visit_time_save: validate + ghi 3 setting ----
function makeSaveCtx(body) {
    const writes = [];
    const settingMock = { write: async (a) => { writes.push(a); return a; } };
    const req = { required: () => {}, baseUrl: '/admin/route', body,
        db: { getModel: (n) => { if (n !== 'res.setting') throw new Error('no ' + n); return settingMock; } } };
    let redirected = null; let nextErr = null;
    const res = { redirect: (u) => { redirected = u; } };
    const next = (e) => { nextErr = e; };
    return { req, res, next, writes, get redirected() { return redirected; }, get nextErr() { return nextErr; } };
}

describe('#12A · controller.visit_time_save', () => {
    it('hợp lệ: ghi 3 setting (min/max/enforce) + redirect saved=1', async () => {
        const ctx = makeSaveCtx({ min: '5', max: '30', enforce: 'block' });
        await ctrl.visit_time_save(ctx.req, ctx.res, ctx.next);
        assert.equal(ctx.nextErr, null);
        assert.equal(ctx.writes.length, 3);
        const byId = Object.fromEntries(ctx.writes.map((w) => [w.id, w._value]));
        assert.equal(byId['route.min_minutes_at_point'], '5');
        assert.equal(byId['route.max_minutes_at_point'], '30');
        assert.equal(byId['route.min_visit_enforce'], 'block');
        assert.equal(ctx.redirected, '/admin/route/settings/visit-time?saved=1');
    });
    it('enforce lạ → chuẩn hoá "warn"', async () => {
        const ctx = makeSaveCtx({ min: '0', max: '0', enforce: 'xxx' });
        await ctrl.visit_time_save(ctx.req, ctx.res, ctx.next);
        const byId = Object.fromEntries(ctx.writes.map((w) => [w.id, w._value]));
        assert.equal(byId['route.min_visit_enforce'], 'warn');
    });
    it('min > max → lỗi, không ghi', async () => {
        const ctx = makeSaveCtx({ min: '40', max: '30', enforce: 'warn' });
        await ctrl.visit_time_save(ctx.req, ctx.res, ctx.next);
        assert.ok(ctx.nextErr instanceof Error);
        assert.match(ctx.nextErr.message, /lớn hơn tối đa/);
        assert.equal(ctx.writes.length, 0);
    });
    it('số âm → kẹp về 0', async () => {
        const ctx = makeSaveCtx({ min: '-3', max: '10', enforce: 'warn' });
        await ctrl.visit_time_save(ctx.req, ctx.res, ctx.next);
        const byId = Object.fromEntries(ctx.writes.map((w) => [w.id, w._value]));
        assert.equal(byId['route.min_minutes_at_point'], '0');
    });
});

// ---- #12B · rt.visit.close: ép thời gian tối thiểu ----
function makeVisit(rules) {
    const m = new RtVisit(baseDb({ 'rt.visit.step': { search: async () => [{ step: 'checkin' }, { step: 'checkout' }] } }));
    m.context = { user: { id: 7 } };
    m._rules = async () => rules;
    m.findById = async () => ({ id: 1, saleman: 7, checkin_at: '2026-06-17T00:00:00Z' });
    m.write = async (a) => Object.assign({ id: a.id }, a);
    return m;
}
const RULES = (enforce) => ({ required_steps: ['checkin', 'checkout'], min_minutes_at_point: 5, min_visit_enforce: enforce });

describe('#12B · rt.visit.close ép thời gian tối thiểu', () => {
    it('block + chưa đủ giờ → throw, KHÔNG đóng', async () => {
        const writes = [];
        const m = makeVisit(RULES('block'));
        m.write = async (a) => { writes.push(a); return { id: a.id }; };
        await assert.rejects(
            () => m.close({ visit: 1, at: '2026-06-17T00:02:00Z' }), // 2 phút < 5
            /Chưa đủ thời gian tối thiểu/
        );
        assert.equal(writes.length, 0, 'không ghi (không đóng)');
    });
    it('warn + chưa đủ giờ → đóng kèm warning under_min', async () => {
        const m = makeVisit(RULES('warn'));
        const r = await m.close({ visit: 1, at: '2026-06-17T00:02:00Z' });
        assert.equal(r.status, m.STATUS.DONE);
        assert.equal(r.duration_minutes, 2);
        assert.equal(r.warning, 'under_min');
        assert.equal(r.min_minutes, 5);
    });
    it('đủ giờ → đóng bình thường, không warning', async () => {
        const m = makeVisit(RULES('block'));
        const r = await m.close({ visit: 1, at: '2026-06-17T00:10:00Z' }); // 10 phút ≥ 5
        assert.equal(r.status, m.STATUS.DONE);
        assert.equal(r.duration_minutes, 10);
        assert.ok(!('warning' in r));
    });
});
