const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const ctrl = require('../controller');

// 65A · Việc 2 — màn admin "Các bước viếng thăm": controller.visit_steps (GET) + visit_steps_save (POST)
function makeCtx({ body = {}, query = {}, settings = {} } = {}) {
    const writes = [];
    const settingMock = {
        readStr: async (id) => (Object.prototype.hasOwnProperty.call(settings, id) ? settings[id] : null),
        write: async (a) => { writes.push(a); return a; },
    };
    const req = { required: () => {}, baseUrl: '/admin/route', body, query,
        db: { getModel: (n) => { if (n !== 'res.setting') throw new Error('no ' + n); return settingMock; } } };
    let redirected = null; let nextErr = null; let rendered = null;
    const res = { redirect: (u) => { redirected = u; }, render: (view, data) => { rendered = { view, data }; } };
    const next = (e) => { nextErr = e; };
    return { req, res, next, writes, get redirected() { return redirected; }, get nextErr() { return nextErr; }, get rendered() { return rendered; } };
}

const STEPS_ALL = ['checkin', 'order', 'display_photo', 'stock_check', 'note', 'checkout'];

describe('65A · controller.visit_steps (GET)', () => {
    it('chưa cấu hình → render 6 bước theo required_steps hiện hành (mặc định checkin+checkout bắt buộc)', async () => {
        const ctx = makeCtx();
        await ctrl.visit_steps(ctx.req, ctx.res, ctx.next);
        assert.equal(ctx.nextErr, null);
        assert.equal(ctx.rendered.view, 'route:visit-steps');
        const rows = ctx.rendered.data.steps;
        assert.deepEqual(rows.map((r) => r.step), STEPS_ALL);
        assert.ok(rows.every((r) => r.present === true));
        assert.deepEqual(rows.filter((r) => r.required).map((r) => r.step), ['checkin', 'checkout']);
        assert.equal(rows[0].locked, true);
        assert.equal(rows[5].locked, true);
        assert.equal(rows[1].locked, false);
        assert.ok(rows.every((r) => typeof r.label === 'string' && r.label.length > 0), 'có nhãn tiếng Việt');
    });

    it('đã cấu hình → render đúng thứ tự + cờ đã lưu', async () => {
        const ctx = makeCtx({
            settings: { 'route.visit_steps': JSON.stringify([
                { step: 'checkin', present: true, required: true },
                { step: 'note', present: true, required: true },
                { step: 'order', present: false, required: false },
                { step: 'checkout', present: true, required: true },
            ]) },
        });
        await ctrl.visit_steps(ctx.req, ctx.res, ctx.next);
        const rows = ctx.rendered.data.steps;
        assert.deepEqual(rows.map((r) => r.step), ['checkin', 'note', 'order', 'display_photo', 'stock_check', 'checkout']);
        assert.equal(rows[1].required, true);
        assert.equal(rows[2].present, false);
    });
});

describe('65A · controller.visit_steps_save (POST)', () => {
    const goodBody = { steps_json: JSON.stringify([
        { step: 'checkin', present: true, required: true },
        { step: 'stock_check', present: true, required: true },
        { step: 'order', present: true, required: false },
        { step: 'display_photo', present: false, required: false },
        { step: 'note', present: true, required: false },
        { step: 'checkout', present: true, required: true },
    ]) };

    it('hợp lệ → ghi route.visit_steps (chuẩn hoá) + route.required_steps DẪN XUẤT, redirect saved=1', async () => {
        const ctx = makeCtx({ body: goodBody });
        await ctrl.visit_steps_save(ctx.req, ctx.res, ctx.next);
        assert.equal(ctx.nextErr, null);
        const byId = Object.fromEntries(ctx.writes.map((w) => [w.id, w._value]));
        const saved = JSON.parse(byId['route.visit_steps']);
        assert.deepEqual(saved.map((s) => s.step), ['checkin', 'stock_check', 'order', 'display_photo', 'note', 'checkout']);
        assert.deepEqual(JSON.parse(byId['route.required_steps']), ['checkin', 'stock_check', 'checkout']);
        assert.match(ctx.redirected, /visit-steps\?saved=1$/);
    });

    it('client tắt checkin/checkout → server ÉP LẠI present+required (không tin client)', async () => {
        const ctx = makeCtx({ body: { steps_json: JSON.stringify([
            { step: 'checkin', present: false, required: false },
            { step: 'order', present: true, required: false },
            { step: 'checkout', present: false, required: false },
        ]) } });
        await ctrl.visit_steps_save(ctx.req, ctx.res, ctx.next);
        const byId = Object.fromEntries(ctx.writes.map((w) => [w.id, w._value]));
        const saved = JSON.parse(byId['route.visit_steps']);
        const ci = saved.find((s) => s.step === 'checkin'); const co = saved.find((s) => s.step === 'checkout');
        assert.deepEqual([ci.present, ci.required, co.present, co.required], [true, true, true, true]);
        assert.deepEqual(JSON.parse(byId['route.required_steps']), ['checkin', 'checkout']);
    });

    it('required mà present:false → server set present=true', async () => {
        const ctx = makeCtx({ body: { steps_json: JSON.stringify([{ step: 'note', present: false, required: true }]) } });
        await ctrl.visit_steps_save(ctx.req, ctx.res, ctx.next);
        const saved = JSON.parse(Object.fromEntries(ctx.writes.map((w) => [w.id, w._value]))['route.visit_steps']);
        const n = saved.find((s) => s.step === 'note');
        assert.deepEqual([n.present, n.required], [true, true]);
    });

    it('JSON hỏng / không phải mảng → KHÔNG ghi, redirect kèm err (không báo thành công giả)', async () => {
        for (const bad of ['{bad', '"abc"', '[]']) {
            const ctx = makeCtx({ body: { steps_json: bad } });
            await ctrl.visit_steps_save(ctx.req, ctx.res, ctx.next);
            assert.equal(ctx.writes.length, 0, `không ghi với input ${bad}`);
            assert.match(ctx.redirected, /visit-steps\?err=/);
            assert.doesNotMatch(ctx.redirected, /saved=1/);
        }
    });

    it('lỗi ghi DB → next(error), không redirect saved', async () => {
        const ctx = makeCtx({ body: goodBody });
        ctx.req.db.getModel = () => ({ write: async () => { throw new Error('db down'); }, readStr: async () => null });
        await ctrl.visit_steps_save(ctx.req, ctx.res, ctx.next);
        assert.ok(ctx.nextErr instanceof Error);
        assert.equal(ctx.redirected, null);
    });
});
