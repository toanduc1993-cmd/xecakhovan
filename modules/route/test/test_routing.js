const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { optimizeOrder, routeDistance, twoOpt } = require('../lib/tsp');
const { buildRoutePointHistory } = require('../lib/route_history');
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
        // gói gộp C: KH đã đủ Chủ cửa hàng + phân khúc (kiểm hiệu lực sau khi áp changes)
        ext.first = async () => ({ id: 1, customer: 115, contact_name: 'Chị Hiền', status: 'active' });
        ext._customer_segment = async () => 'N3';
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

describe('Guide 23 · rt.route.route_points (panel tuyến — tab Khách hàng/Bản đồ)', () => {
    function makeRoute(models = {}) { const m = new RtRoute(baseDb(models)); m.context = { user: { id: 7 } }; return m; }
    it('gộp line + customer + ext + nhóm + tần suất tuần W1-W4 + lat/lng', async () => {
        const m = makeRoute({
            'rt.route.line': { search: async () => [
                { id: 11, route: 9, customer: 100, sequence: 2, freq: 'F2', weekdays: [4], active: true },
                { id: 12, route: 9, customer: 101, sequence: 1, freq: 'F4', weekdays: [2], active: true },
            ] },
            'wh.customer': { search: async () => [
                { id: 100, code: 'KH100', name: 'A', contact_number: '09', email: 'a@x', address_raw: 'HN', address_lat: 21.0, address_lng: 105.8 },
                { id: 101, code: 'KH101', name: 'B', contact_number: '08', email: '', address_lat: 20.5, address_lng: 106.1 },
            ] },
            'rt.customer.ext': { search: async () => [{ customer: 100, customer_type: 'PP', area: 'CG', status: 'active' }] },
            'sale.customer.group.member': { search: async () => [{ customer: 100, customer_group_name: 'Rượu' }] },
            'rt.route.assignment': { search: async () => [] },
        });
        m.first = async () => ({ id: 9, code: 'R9', name: 'Tuyến 9', area: 'HN', region: 'MB', unlimited: false, visit_weekdays: [5], start_date: '2026-01-01', active: true });
        const r = await m.route_points({ route: 9 });
        assert.equal(r.route.code, 'R9');
        assert.equal(r.route.region, 'MB');
        assert.equal(r.route.point_count, 2);
        const byCode = Object.fromEntries(r.customers.map((c) => [c.code, c]));
        assert.deepEqual(byCode.KH100.weeks, [true, false, true, false]); // F2
        assert.deepEqual(byCode.KH101.weeks, [true, true, true, true]);   // F4
        assert.equal(byCode.KH100.customer_type, 'PP');
        assert.equal(byCode.KH100.group, 'Rượu');
        assert.equal(byCode.KH100.lat, 21.0);   // từ address_lat
        assert.equal(byCode.KH101.lat, 20.5);   // từ address_lat
        assert.equal(byCode.KH100.seq, 2);
    });
    it('thiếu tuyến → lỗi', async () => {
        const m = makeRoute({});
        await assert.rejects(() => m.route_points({}), /Thiếu tuyến/);
    });
});

describe('Guide 23 · lib/route_history.buildRoutePointHistory', () => {
    const custById = { 100: { code: 'KH100', name: 'A' }, 101: { code: 'KH101', name: 'B' } };
    it('Thêm từ log tạo (info.route), Xóa từ log delete (parse domains) + map KH; loại tuyến khác', () => {
        const logs = [
            { action: 'tạo mới', category: 'rt.route.line', objectid: 11, info: { route: 9, customer: 100 }, created_at: '2026-06-01T01:00:00Z', username: 'asm' },
            { action: 'tạo mới', category: 'rt.route.line', objectid: 12, info: { route: 9, customer: 101 }, created_at: '2026-06-02T01:00:00Z', username: 'asm' },
            { action: 'tạo mới', category: 'rt.route.line', objectid: 13, info: { route: 7, customer: 999 }, created_at: '2026-06-02T02:00:00Z', username: 'x' },
            { action: 'xóa', category: 'rt.route.line.delete', objectid: 0, info: { domains: [['id', 'IN', [11]]] }, created_at: '2026-06-03T03:00:00Z', username: 'mgr' },
        ];
        const rows = buildRoutePointHistory(logs, { routeId: 9, custById });
        assert.equal(rows.length, 3); // 2 thêm + 1 xóa (loại tuyến 7)
        assert.equal(rows[0].hanh_dong, 'Xóa');   // mới nhất trước
        assert.equal(rows[0].ma_kh, 'KH100');
        assert.equal(rows[0].nguoi, 'mgr');
        assert.equal(rows[2].hanh_dong, 'Thêm');
        assert.equal(rows[2].ma_kh, 'KH100');
        assert.equal(rows[0]['#'], 1);
    });
    it('lọc q theo mã/tên', () => {
        const logs = [
            { action: 'tạo mới', category: 'rt.route.line', objectid: 11, info: { route: 9, customer: 100 }, created_at: '2026-06-01T01:00:00Z', username: 'a' },
            { action: 'tạo mới', category: 'rt.route.line', objectid: 12, info: { route: 9, customer: 101 }, created_at: '2026-06-02T01:00:00Z', username: 'a' },
        ];
        const rows = buildRoutePointHistory(logs, { routeId: 9, custById, q: 'KH101' });
        assert.equal(rows.length, 1);
        assert.equal(rows[0].ma_kh, 'KH101');
    });
    it('lọc theo kỳ from/to (ngày VN GMT+7)', () => {
        const logs = [
            { action: 'tạo mới', category: 'rt.route.line', objectid: 11, info: { route: 9, customer: 100 }, created_at: '2026-06-01T01:00:00Z', username: 'a' },
            { action: 'tạo mới', category: 'rt.route.line', objectid: 12, info: { route: 9, customer: 101 }, created_at: '2026-06-10T01:00:00Z', username: 'a' },
        ];
        const rows = buildRoutePointHistory(logs, { routeId: 9, custById, from: '2026-06-05', to: '2026-06-30' });
        assert.equal(rows.length, 1);
        assert.equal(rows[0].ma_kh, 'KH101');
    });
});

describe('Guide 23 · rt.route.route_point_history (đọc sys.log)', () => {
    function makeRoute(models = {}) { const m = new RtRoute(baseDb(models)); m.context = { user: { id: 7 } }; return m; }
    it('đọc sys.log + map customer + trả rows (mới nhất trước)', async () => {
        const logs = [
            { action: 'tạo mới', category: 'rt.route.line', objectid: 11, info: { route: 9, customer: 100 }, created_at: '2026-06-01T01:00:00Z', username: 'asm' },
            { action: 'xóa', category: 'rt.route.line.delete', objectid: 0, info: { domains: [['id', 'IN', [11]]] }, created_at: '2026-06-03T03:00:00Z', username: 'mgr' },
        ];
        const m = makeRoute({
            'sys.log': { search: async () => logs },
            'wh.customer': { search: async () => [{ id: 100, code: 'KH100', name: 'A' }] },
        });
        const r = await m.route_point_history({ route: 9 });
        assert.equal(r.rows.length, 2);
        assert.equal(r.rows[0].hanh_dong, 'Xóa');
        assert.equal(r.rows[0].ma_kh, 'KH100');
        assert.equal(r.rows[1].hanh_dong, 'Thêm');
    });
    it('thiếu tuyến → lỗi', async () => {
        const m = makeRoute({});
        await assert.rejects(() => m.route_point_history({}), /Thiếu tuyến/);
    });
});

describe('Guide 23 (bám đường) · rt.route.route_directions (Goong proxy)', () => {
    const SAMPLE = '_p~iF~ps|U_ulLnnqC_mqNvxq`@'; // mẫu Google → 3 điểm
    function makeDir(opts) {
        opts = opts || {};
        const calls = { dir: 0 };
        const m = new RtRoute(baseDb({
            'res.setting': { readStr: async (k) => {
                if (k === 'goong.enabled') return opts.enabled === false ? 'false' : 'true';
                if (k === 'goong.api_key') return opts.apiKey !== undefined ? opts.apiKey : 'KEY123';
                return '';
            } },
            'wh.customer': { search: async () => opts.custs || [] },
        }));
        m.context = { user: { id: 7 } };
        m.__lp = opts.lp || [];
        m._line_points = async () => m.__lp;
        m._directions_service = () => ({ getDirections: async () => {
            calls.dir++;
            if (opts.apiError) throw new Error('boom');
            return opts.dirResult || { overview_polyline: SAMPLE, total_distance: 1000, total_duration: 600 };
        } });
        return { m, calls };
    }
    const pt = (id, seq, lat, lng, customer) => ({ line: { id, sequence: seq, customer: customer || id }, lat, lng });

    it('<2 điểm có toạ độ → ok:false not_enough_points (không gọi service)', async () => {
        const { m, calls } = makeDir({ lp: [pt(1, 1, 21, 105)] });
        const r = await m.route_directions({ route: 9 });
        assert.equal(r.ok, false);
        assert.equal(r.reason, 'not_enough_points');
        assert.equal(calls.dir, 0);
    });
    it('ok: decode overview_polyline → coords [lng,lat] + km/phút', async () => {
        const { m, calls } = makeDir({ lp: [pt(1, 1, 38.5, -120.2), pt(2, 2, 43.2, -126.4)] });
        const r = await m.route_directions({ route: 9 });
        assert.equal(r.ok, true);
        assert.equal(r.coords.length, 3);
        assert.deepEqual(r.coords[0], [-120.2, 38.5]);
        assert.equal(r.total_distance_m, 1000);
        assert.equal(r.total_duration_s, 600);
        assert.equal(calls.dir, 1);
    });
    it('cache: gọi lần 2 cùng tuyến → KHÔNG gọi lại service', async () => {
        const { m, calls } = makeDir({ lp: [pt(1, 1, 38.5, -120.2), pt(2, 2, 43.2, -126.4)] });
        await m.route_directions({ route: 9 });
        await m.route_directions({ route: 9 });
        assert.equal(calls.dir, 1);
    });
    it('đổi seq → cache miss (gọi lại service)', async () => {
        const { m, calls } = makeDir({ lp: [pt(1, 1, 38.5, -120.2), pt(2, 2, 43.2, -126.4)] });
        await m.route_directions({ route: 9 });
        m.__lp = [pt(1, 2, 38.5, -120.2), pt(2, 1, 43.2, -126.4)];
        await m.route_directions({ route: 9 });
        assert.equal(calls.dir, 2);
    });
    it('refresh=1 → bỏ qua cache', async () => {
        const { m, calls } = makeDir({ lp: [pt(1, 1, 38.5, -120.2), pt(2, 2, 43.2, -126.4)] });
        await m.route_directions({ route: 9 });
        await m.route_directions({ route: 9, refresh: 1 });
        assert.equal(calls.dir, 2);
    });
    it('API lỗi → ok:false api_error (KHÔNG ném)', async () => {
        const { m } = makeDir({ apiError: true, lp: [pt(1, 1, 38.5, -120.2), pt(2, 2, 43.2, -126.4)] });
        const r = await m.route_directions({ route: 9 });
        assert.equal(r.ok, false);
        assert.equal(r.reason, 'api_error');
        assert.match(r.detail, /boom/); // phơi message lỗi để chẩn đoán
    });
    it('Goong tắt → ok:false disabled (không gọi service)', async () => {
        const { m, calls } = makeDir({ enabled: false, lp: [pt(1, 1, 38.5, -120.2), pt(2, 2, 43.2, -126.4)] });
        const r = await m.route_directions({ route: 9 });
        assert.equal(r.reason, 'disabled');
        assert.equal(calls.dir, 0);
    });
    it('key "-" → ok:false disabled', async () => {
        const { m } = makeDir({ apiKey: '-', lp: [pt(1, 1, 38.5, -120.2), pt(2, 2, 43.2, -126.4)] });
        const r = await m.route_directions({ route: 9 });
        assert.equal(r.reason, 'disabled');
    });
    it('>25 điểm → ok:false too_many (không gọi service)', async () => {
        const lp = [];
        for (let i = 1; i <= 26; i++) lp.push(pt(i, i, 21 + i * 0.01, 105 + i * 0.01));
        const { m, calls } = makeDir({ lp });
        const r = await m.route_directions({ route: 9 });
        assert.equal(r.reason, 'too_many');
        assert.equal(calls.dir, 0);
    });
    it('skipped: KH thiếu toạ độ trả mã KH', async () => {
        const lp = [pt(1, 1, 38.5, -120.2), pt(2, 2, 43.2, -126.4), pt(3, 3, null, null, 99)];
        const { m } = makeDir({ lp, custs: [{ id: 99, code: 'KH99' }] });
        const r = await m.route_directions({ route: 9 });
        assert.equal(r.ok, true);
        assert.deepEqual(r.skipped, ['KH99']);
    });
    it('optimize=true: sắp lại thứ tự ghé (matrix + 2-opt), KHÔNG ghi sequence, trả order', async () => {
        const { m, calls } = makeDir({ lp: [pt(1, 1, 0, 0), pt(2, 2, 0, 2), pt(3, 3, 0, 1)] });
        // ma trận: điểm giữa (line 3) là index 2 → thứ tự tối ưu 0,2,1 → line ids [1,3,2]
        m._distance_matrix = async () => ([[0, 2, 1], [2, 0, 1], [1, 1, 0]]);
        const r = await m.route_directions({ route: 9, optimize: true });
        assert.equal(r.ok, true);
        assert.equal(r.optimized, true);
        assert.deepEqual(r.order, [1, 3, 2]); // đổi thứ tự, KHÔNG đụng DB (chỉ trả về)
        assert.equal(calls.dir, 1);
    });
    it('không optimize: order theo seq + optimized=false', async () => {
        const { m } = makeDir({ lp: [pt(1, 1, 38.5, -120.2), pt(2, 2, 43.2, -126.4)] });
        const r = await m.route_directions({ route: 9 });
        assert.equal(r.optimized, false);
        assert.deepEqual(r.order, [1, 2]);
    });
    it('thiếu tuyến → lỗi', async () => {
        const { m } = makeDir({});
        await assert.rejects(() => m.route_directions({}), /Thiếu tuyến/);
    });
});
