const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const auth = require('../auth');

const logger = { info() {}, debug() {}, warn() {}, error() {} };
const fakeDb = { pool: {}, app: { logger, getContext: () => ({}) }, getModel: () => { throw new Error('no'); } };

// Method App (sale) gọi → BẮT BUỘC quyền rt_mobile (sale không có rt_view/rt_manage).
const MOBILE_METHODS = {
    'rt.mobile': ['sync_bootstrap', 'sync_delta', 'today_route', 'day_briefing', 'customer_360', 'daily_kpi', 'customer_draft_create', 'customer_request_edit', 'upload'],
    'rt.attendance': ['check_in', 'check_out', 'leave'],
    'rt.visit': ['open', 'save_step', 'close', 'list'],
    'rt.offroute': ['request'],
    'rt.survey': ['forms', 'submit'],
    'rt.track': ['push'],
};

describe('Integration · quyền method App = rt_mobile', () => {
    for (const [model, methods] of Object.entries(MOBILE_METHODS)) {
        it(`${model}: ${methods.join('/')} → rt_mobile`, () => {
            const M = require(`../models/${model}`);
            const perms = new M(fakeDb).permissions();
            for (const method of methods) {
                const p = perms[method];
                const id = (p && p.id) || p;
                assert.equal(id, auth.MOBILE.id, `${model}/${method} phải yêu cầu rt_mobile (đang: ${id})`);
            }
        });
    }
});

// Method duyệt → rt_approve; giám sát → rt_monitor.
describe('Integration · quyền duyệt/giám sát', () => {
    it('rt.offroute approve/reject + rt.customer.draft approve/reject → rt_approve', () => {
        for (const model of ['rt.offroute', 'rt.customer.draft']) {
            const perms = new (require(`../models/${model}`))(fakeDb).permissions();
            for (const m of ['approve', 'reject']) {
                assert.equal(perms[m].id, auth.APPROVE.id, `${model}/${m} phải rt_approve`);
            }
        }
    });
    it('rt.track latest/analyze → rt_monitor', () => {
        const perms = new (require('../models/rt.track'))(fakeDb).permissions();
        assert.equal(perms.latest.id, auth.MONITOR.id);
        assert.equal(perms.analyze.id, auth.MONITOR.id);
    });
});
