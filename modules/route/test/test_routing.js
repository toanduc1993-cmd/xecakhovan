const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { optimizeOrder, routeDistance, twoOpt } = require('../lib/tsp');
const RtRoute = require('../models/rt.route');
const RtOffroute = require('../models/rt.offroute');
const RtDraft = require('../models/rt.customer.draft');
const RtCustomerExt = require('../models/rt.customer.ext');

const logger = { info() {}, debug() {}, warn() {}, error() {} };
function baseDb(models = {}) {
    return {
        pool: {}, app: { logger, getContext: () => ({}) },
        getModel: (n) => { if (!models[n]) throw new Error('no ' + n); const mm = models[n]; if (!mm.columns) mm.columns = []; if (!mm.tableName) mm.tableName = n.replace(/\./g, '_'); return mm; },
    };
}

describe('E-BE-8 · lib/tsp', () => {
    it('2-opt cải thiện thứ tự xấu trên 4 điểm thẳng hàng', () => {
        // toạ độ index theo vị trí trên đường thẳng: 0,1,2,3; matrix = |i-j|
        const m = [[0, 1, 2, 3], [1, 0, 1, 2], [2, 1, 0, 1], [3, 2, 1, 0]];
        // thứ tự xấu cố ý: 0,2,1,3 → distance 2+1+2=5
        const bad = [0, 2, 1, 3];
        assert.equal(routeDistance(m, bad), 5);
        const opt = twoOpt(m, bad);
        assert.equal(routeDistance(m, opt), 3); // 0,1,2,3
    });
    it('optimizeOrder giữ điểm đầu = 0, trả before/after', () => {
        const m = [[0, 5, 1], [5, 0, 5], [1, 5, 0]];
        const r = optimizeOrder(m, 3);
        assert.equal(r.order[0], 0);
        assert.ok(r.after <= r.before);
    });
    it('≤2 điểm → trả nguyên', () => {
        const r = optimizeOrder([[0, 7], [7, 0]], 2);
        assert.deepEqual(r.order, [0, 1]);
        assert.equal(r.before, 7);
    });
});

describe('E-BE-8 · rt.route.optimize (stub Goong matrix)', () => {
    it('cập nhật sequence theo thứ tự tối ưu', async () => {
        const writes = [];
        const Line = { write: async (a) => { writes.push(a); return a; } };
        const m = new RtRoute(baseDb({ 'rt.route.line': Line }));
        m.context = { user: { id: 7 } };
        m._line_points = async () => ([
            { line: { id: 101 }, lat: 0, lng: 0 },
            { line: { id: 102 }, lat: 0, lng: 2 },
            { line: { id: 103 }, lat: 0, lng: 1 },
        ]);
        m._distance_matrix = async () => ([[0, 2, 1], [2, 0, 1], [1, 1, 0]]); // điểm giữa là index2
        const r = await m.optimize({ route: 12 });
        assert.equal(r.points, 3);
        assert.ok(r.after_distance_m <= r.before_distance_m);
        assert.equal(writes.length, 3); // 3 dòng được set sequence
        // sequence bắt đầu từ 1
        assert.ok(writes.every((w) => w.sequence >= 1));
    });
    it('thiếu điểm có toạ độ → không tối ưu', async () => {
        const m = new RtRoute(baseDb({}));
        m._line_points = async () => ([{ line: { id: 1 }, lat: null, lng: null }]);
        const r = await m.optimize({ route: 12 });
        assert.match(r.message, /Không đủ điểm/);
    });
});

describe('Guide 22 · rt.route trường cấp tuyến + Không giới hạn', () => {
    function makeRoute(models = {}) {
        const m = new RtRoute(baseDb(models));
        m.context = { user: { id: 7 } };
        return m;
    }

    it('write mới: unlimited=true → bỏ qua visit_weekdays (lưu [])', async () => {
        const writes = [];
        const m = makeRoute({});
        m.first = async () => null; // không trùng mã
        m._write = async (a) => { writes.push(a); return { ...a }; };
        const r = await m.write({ code: 'R1', name: 'Tuyến 1', unlimited: true, visit_weekdays: [2, 4] });
        assert.equal(writes[0].unlimited, true);
        assert.equal(writes[0].visit_weekdays, '[]'); // chuỗi JSON rỗng
        assert.deepEqual(r.visit_weekdays, []);        // parse lại về mảng
    });

    it('write mới: visit_weekdays chuẩn hoá 2..8 + serialize JSON', async () => {
        const writes = [];
        const m = makeRoute({});
        m.first = async () => null;
        m._write = async (a) => { writes.push(a); return { ...a }; };
        const r = await m.write({ code: 'R2', name: 'Tuyến 2', visit_weekdays: [4, 2, 8, 1, 2] });
        assert.equal(writes[0].visit_weekdays, '[2,4,8]'); // loại 1, unique+sort
        assert.deepEqual(r.visit_weekdays, [2, 4, 8]);
    });

    it('write cập nhật: đổi cờ unlimited → rebuild bt_saleman_route (syncBtRoute)', async () => {
        let synced = null;
        const m = makeRoute({ 'rt.route.line': { syncBtRoute: async (id) => { synced = id; } } });
        m._write = async (a) => ({ ...a });
        await m.write({ id: 5, unlimited: false, visit_weekdays: [2] });
        assert.equal(synced, 5);
    });

    it('list: expose region/unlimited/visit_weekdays/start_date (unlimited→[])', async () => {
        const m = makeRoute({});
        m.search = async () => [{ id: 1, code: 'R1', name: 'T1', area: 'HN', active: true, region: 'Bắc', unlimited: true, visit_weekdays: [2, 4], start_date: '2026-06-01' }];
        m.count = async () => 1;
        m._salemen_by_route = async () => ({});
        m._point_count_by_route = async () => ({ 1: 3 });
        const res = await m.list({});
        assert.equal(res.rows[0].region, 'Bắc');
        assert.equal(res.rows[0].unlimited, true);
        assert.deepEqual(res.rows[0].visit_weekdays, []); // unlimited bỏ qua thứ
        assert.equal(res.rows[0].start_date, '2026-06-01');
        assert.equal(res.rows[0].point_count, 3);
    });
});

describe('E-BE-8 · rt.offroute workflow', () => {
    function make(policy, existing) {
        const m = new RtOffroute(baseDb({ 'res.setting': { readStr: async () => policy } }));
        m.context = { user: { id: 7 } };
        m.search = async () => (existing ? [existing] : []);
        m._written = [];
        m.write = async (a) => { m._written.push(a); return Object.assign({ id: 9 }, a); };
        return m;
    }
    it('request: policy deny → order_allowed false, status 0', async () => {
        const m = make('deny');
        const r = await m.request({ client_uuid: 'o1', customer: 115, reason: 'x' });
        assert.equal(r.status, 0);
        assert.equal(r.order_allowed, false);
    });
    it('request: policy allow → order_allowed true', async () => {
        const m = make('allow');
        const r = await m.request({ client_uuid: 'o2', customer: 115 });
        assert.equal(r.order_allowed, true);
    });
    it('request idempotent theo client_uuid', async () => {
        const m = make('deny', { id: 9, status: 0, order_allowed: false });
        const r = await m.request({ client_uuid: 'o1' });
        assert.equal(r.id, 9);
        assert.equal(m._written.length, 0);
    });
    it('approve → status 1; reject → status 2 + reject_reason', async () => {
        const m = make('deny');
        const a = await m.approve({ id: 9 });
        assert.equal(a.status, 1);
        const rj = await m.reject({ id: 9, reason: 'Không cần' });
        assert.equal(rj.status, 2);
        assert.equal(m._written.pop().reject_reason, 'Không cần');
    });
});

describe('E-BE-8 · rt.customer.draft.approve', () => {
    it('KH mới → tạo wh.customer + link created_customer', async () => {
        const custWrites = [];
        const Cust = { write: async (a) => { custWrites.push(a); return Object.assign({ id: 500 }, a); } };
        const m = new RtDraft(baseDb({ 'wh.customer': Cust }));
        m.context = { user: { id: 7 } };
        m.findById = async () => ({ id: 4, name: 'Tạp hoá A', contact_number: '09', address_text: 'HN', lat: 21, lng: 105, license_data: {} });
        m._written = [];
        m.write = async (a) => { m._written.push(a); return a; };
        const r = await m.approve({ id: 4 });
        assert.equal(r.customer, 500);
        assert.equal(r.status, 1);
        assert.equal(custWrites[0].name, 'Tạp hoá A');
        assert.equal(custWrites[0].code, 'KH-RT-4');
        assert.equal(custWrites[0].meta.lat, 21);
        assert.equal(m._written[0].created_customer, 500);
    });
    it('yêu cầu sửa (edit_for) → áp changes qua save_full (trường chung vào wh.customer)', async () => {
        const custWrites = [];
        const Cust = { first: async () => null, write: async (a) => { custWrites.push(a); return a; } };
        // RtCustomerExt thật: save_full tách trường chung → wh.customer (contact_number là trường chung).
        const ext = new RtCustomerExt(baseDb({ 'wh.customer': Cust }));
        ext.context = { user: { id: 7 } };
        ext.first = async () => null;
        ext.write = async () => ({ id: 1 });
        const m = new RtDraft(baseDb({ 'wh.customer': Cust, 'rt.customer.ext': ext }));
        m.context = { user: { id: 7 } };
        m.findById = async () => ({ id: 5, license_data: { edit_for: 115, changes: { contact_number: '0999' } } });
        m._written = [];
        m.write = async (a) => { m._written.push(a); return a; };
        const r = await m.approve({ id: 5 });
        assert.equal(r.customer, 115);
        assert.equal(custWrites[0].id, 115);
        assert.equal(custWrites[0].contact_number, '0999');
        assert.equal(m._written[0].created_customer, 115);
    });
});
