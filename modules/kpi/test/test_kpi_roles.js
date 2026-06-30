const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const roles = require('../lib/roles');
const KpiSalemanRole = require('../models/kpi.saleman.role');

describe('roles · derive (suy mặc định)', () => {
    it('có KPI channel_revenue → GDKD', () => {
        assert.equal(roles.derive([{ definition: { object: 'combo' } }, { definition: { object: 'channel_revenue' } }]), 'GDKD');
    });
    it('không có channel_revenue → NVKD', () => {
        assert.equal(roles.derive([{ definition: { object: 'combo' } }]), 'NVKD');
        assert.equal(roles.derive([]), 'NVKD');
    });
});

describe('roles · resolve (tường minh > suy)', () => {
    function db(explicitRows) {
        return { getModel: (n) => { assert.equal(n, 'kpi.saleman.role'); return { search: async () => explicitRows }; } };
    }
    it('ưu tiên role tường minh; còn lại suy', async () => {
        const assignments = [
            { saleman: 1, definition: { object: 'channel_revenue' } },
            { saleman: 2, definition: { object: 'combo' } },
            { saleman: 3, definition: { object: 'combo' } },
        ];
        const r = await roles.resolve(db([{ saleman: 3, role: 'GSBH' }]), assignments);
        assert.equal(r[1], 'GDKD'); // suy: channel_revenue
        assert.equal(r[2], 'NVKD'); // suy: mặc định
        assert.equal(r[3], 'GSBH'); // tường minh
    });
});

describe('kpi.saleman.role · write (upsert + validate)', () => {
    function makeModel(cap, existing) {
        const stub = { columns: ['id'], tableName: 't' };
        const db = { getModel: () => stub, app: { logger: { warn() {}, error() {}, info() {}, debug() {} } }, log() {} };
        const m = new KpiSalemanRole(db);
        m.first = async () => existing || null;
        m._write = async (args) => { if (cap) cap.w = args; return args; };
        return m;
    }
    it('role hợp lệ, chưa có → ghi mới (không id)', async () => {
        const cap = {};
        await makeModel(cap).write({ saleman: 7, role: 'GSBH' });
        assert.equal(cap.w.role, 'GSBH');
        assert.equal(cap.w.id, undefined);
    });
    it('đã có → upsert (gắn id)', async () => {
        const cap = {};
        await makeModel(cap, { id: 5 }).write({ saleman: 7, role: 'NVKD' });
        assert.equal(cap.w.id, 5);
    });
    it('role không hợp lệ → lỗi', async () => {
        await assert.rejects(() => makeModel().write({ saleman: 7, role: 'XYZ' }), /không hợp lệ/);
    });
});
