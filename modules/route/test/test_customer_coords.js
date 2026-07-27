const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { customerCoords } = require('../lib/points');
const RtCustomerExt = require('../models/rt.customer.ext');
const RtMobile = require('../models/rt.mobile');
const RtVisit = require('../models/rt.visit');

const logger = { info() {}, debug() {}, warn() {}, error() {} };
function baseDb(models = {}) {
    return {
        pool: {}, app: { logger, getContext: () => ({}) },
        getModel: (n) => { if (!models[n]) throw new Error('no ' + n); const mm = models[n]; if (!mm.columns) mm.columns = []; if (!mm.tableName) mm.tableName = n.replace(/\./g, '_'); return mm; },
    };
}

/* ===================== BE-2 · customerCoords (helper đọc DÙNG CHUNG) ===================== */

describe('toạ độ KH · lib/points.customerCoords', () => {
    it('ưu tiên rt_customer_ext.lat/lng (kèm source)', () => {
        const r = customerCoords({ id: 5, address_lat: 20, address_lng: 100 }, { lat: 21.02, lng: 105.85, coords_source: 'sale_gps' });
        assert.deepEqual(r, { lat: 21.02, lng: 105.85, source: 'sale_gps' });
    });
    it('ext thiếu 1 trong 2 → coi như CHƯA có, fallback res_address', () => {
        const r = customerCoords({ address_lat: 20, address_lng: 100 }, { lat: 21, lng: null });
        assert.deepEqual(r, { lat: 20, lng: 100, source: 'address' });
    });
    it('không ext → fallback res_address (address_lat trước, lat sau)', () => {
        assert.deepEqual(customerCoords({ address_lat: 20, address_lng: 100 }, null), { lat: 20, lng: 100, source: 'address' });
        assert.deepEqual(customerCoords({ lat: 19, lng: 99 }, null), { lat: 19, lng: 99, source: 'address' });
    });
    it('không có gì → null', () => {
        assert.deepEqual(customerCoords({}, null), { lat: null, lng: null, source: null });
        assert.deepEqual(customerCoords(null, null), { lat: null, lng: null, source: null });
    });
});

describe('toạ độ KH · rt.customer.ext.overlay_coords (phủ ext lên address_lat/lng)', () => {
    function makeExt(extRows) {
        const m = new RtCustomerExt(baseDb({}));
        m.context = { user: { id: 7 } };
        m.search = async () => extRows;
        return m;
    }
    it('KH có ext coords → address_lat/lng bị thay bằng ext; KH khác giữ nguyên', async () => {
        const m = makeExt([{ customer: 5, lat: 21.02, lng: 105.85, coords_source: 'sale_gps' }]);
        const rows = [{ id: 5, address_lat: 20, address_lng: 100 }, { id: 6, address_lat: 19, address_lng: 99 }];
        await m.overlay_coords(rows);
        assert.equal(rows[0].address_lat, 21.02);
        assert.equal(rows[0].coords_source, 'sale_gps');
        assert.equal(rows[1].address_lat, 19); // không ext → giữ address
    });
    it('lỗi đọc ext → soft-fail, giữ nguyên danh sách', async () => {
        const m = makeExt(null);
        m.search = async () => { throw new Error('db down'); };
        const rows = [{ id: 5, address_lat: 20 }];
        await m.overlay_coords(rows);
        assert.equal(rows[0].address_lat, 20);
    });
});

/* ===================== BE-4 · rt.mobile.update_customer_coords ===================== */

describe('toạ độ KH · rt.mobile.update_customer_coords (guard chặt + idempotent + audit)', () => {
    function makeMobile(fx) {
        const spy = { extWrites: [], logs: [] };
        const models = {
            'rt.customer.ext': {
                first: async () => fx.ext || null,
                write: async (a) => { spy.extWrites.push(a); return Object.assign({ id: 4 }, a); },
                // mô phỏng upsert thật: UPDATE giữ status, INSERT bù status/coords_untrusted
                upsert_by_customer: async (customer, fields) => {
                    const data = Object.assign({}, fields, { customer });
                    if (fx.ext) data.id = fx.ext.id;
                    else { if (data.status == null) data.status = 'active'; if (data.coords_untrusted == null) data.coords_untrusted = false; }
                    spy.extWrites.push(data);
                    return Object.assign({ id: 4 }, data);
                },
            },
            // guard tuyến đọc rt.* (route_membership) — không còn bt_saleman_route
            'rt.route.assignment': { search: async () => (fx.inRoute === false ? [] : [{ saleman: 7, route: 10, from_date: null, to_date: null }]) },
            'rt.route.line': { first: async () => (fx.inRoute === false ? null : { id: 1, route: 10, customer: 5, active: true }) },
            'rt.visit': { first: async (d) => { spy.visitDomains = d; return fx.visit === false ? null : { id: 9 }; } },
            'bt.saleman.checkin': { first: async () => (fx.btCheckin ? { id: 3 } : null) },
            'res.setting': { readInt: async (k, def) => (fx.settings && fx.settings[k] != null ? fx.settings[k] : def) },
            'wh.customer': { search: async () => [Object.assign({ id: 5 }, fx.cust || {})] },
            'sys.log': { write: async (a) => { spy.logs.push(a); return a; } },
        };
        const m = new RtMobile(baseDb(models));
        m.context = { user: { id: 7, username: 'cvkd1' } };
        m._spy = spy;
        return m;
    }
    const good = { client_uuid: 'u1', customer: 5, lat: 21.0, lng: 105.0, accuracy_m: 10 };

    it('quyền MOBILE', () => {
        const m = makeMobile({});
        const auth = require('../auth');
        assert.equal(m.permissions().update_customer_coords, auth.MOBILE);
    });
    it('guard 1 — KH ngoài tuyến → chặn', async () => {
        const m = makeMobile({ inRoute: false });
        await assert.rejects(() => m.update_customer_coords(good), /không thuộc tuyến của bạn/);
    });
    it('guard 2 — chưa check-in + KHÔNG có visit_client_uuid → reason not_checked_in (thông báo cũ)', async () => {
        const m = makeMobile({ visit: false });
        const r = await m.update_customer_coords(good);
        assert.equal(r.ok, false);
        assert.equal(r.reason, 'not_checked_in');
        assert.match(r.message, /Cần check-in tại điểm bán/);
    });
    it('guard 2 — chưa thấy check-in trên server NHƯNG có visit_client_uuid (outbox chưa sync) → checkin_not_synced, KHÔNG nói "cần check-in"', async () => {
        const m = makeMobile({ visit: false });
        const r = await m.update_customer_coords(Object.assign({}, good, { visit_client_uuid: 'v-offline-1' }));
        assert.equal(r.ok, false);
        assert.equal(r.reason, 'checkin_not_synced');
        assert.match(r.message, /chưa đồng bộ/);
        assert.doesNotMatch(r.message, /Cần check-in tại điểm bán/); // thông báo cũ SAI sự thật trong ca này
    });
    it('guard 2 — check-in qua đường pilot (bt_saleman_checkin, không có rt.visit) → VẪN qua', async () => {
        const m = makeMobile({ visit: false, btCheckin: true });
        const r = await m.update_customer_coords(good);
        assert.equal(r.ok, true);
    });
    it('guard 2 — CỬA SỔ GIỜ thay vì "hôm nay": điều kiện checkin_at >= now−12h (mặc định), miễn nhiễm múi giờ', async () => {
        const m = makeMobile({});
        await m.update_customer_coords(good);
        const cond = m._spy.visitDomains.find((d) => Array.isArray(d) && d[0] === 'checkin_at' && d[1] === '>=');
        assert.ok(cond, 'phải có chặn dưới checkin_at');
        const hoursAgo = (Date.now() - new Date(cond[2]).getTime()) / 3600000;
        assert.ok(hoursAgo > 11.9 && hoursAgo < 12.1, 'mặc định 12 giờ, không phải startOf(day): ' + hoursAgo);
        // KHÔNG còn chặn trên theo cuối ngày (check-in 6:30 sáng VN = 23:30 UTC hôm trước vẫn lọt cửa sổ)
        assert.ok(!m._spy.visitDomains.some((d) => Array.isArray(d) && d[0] === 'checkin_at' && d[1] === '<='), 'bỏ ràng buộc cùng ngày');
    });
    it('guard 2 — ngưỡng giờ đọc từ setting route.coords_checkin_window_h', async () => {
        const m = makeMobile({ settings: { 'route.coords_checkin_window_h': 2 } });
        await m.update_customer_coords(good);
        const cond = m._spy.visitDomains.find((d) => Array.isArray(d) && d[0] === 'checkin_at' && d[1] === '>=');
        const hoursAgo = (Date.now() - new Date(cond[2]).getTime()) / 3600000;
        assert.ok(hoursAgo > 1.9 && hoursAgo < 2.1, 'ngưỡng 2h từ setting: ' + hoursAgo);
    });
    it('guard 3 — accuracy vượt ngưỡng (mặc định 50m, đọc setting) → chặn', async () => {
        const m = makeMobile({});
        await assert.rejects(() => m.update_customer_coords(Object.assign({}, good, { accuracy_m: 80 })), /GPS chưa đủ chính xác/);
        const m2 = makeMobile({ settings: { 'route.coords_max_accuracy_m': 100 } });
        const r2 = await m2.update_customer_coords(Object.assign({}, good, { accuracy_m: 80 }));
        assert.equal(r2.ok, true); // ngưỡng admin chỉnh 100m → 80m qua
    });
    it('guard 4 — is_mock → chặn', async () => {
        const m = makeMobile({});
        await assert.rejects(() => m.update_customer_coords(Object.assign({}, good, { is_mock: true })), /mock/i);
    });
    it('guard 5 — lệch > 5km, không confirm → need_confirm, KHÔNG ghi; confirm=true → ghi', async () => {
        // toạ độ cũ từ ext: ~Hà Nội; toạ độ mới ~TP.HCM (lệch >> 5km)
        const ext = { id: 4, customer: 5, lat: 21.0, lng: 105.8, coords_client_uuid: 'old' };
        const m = makeMobile({ ext });
        const arg = { client_uuid: 'u2', customer: 5, lat: 10.8, lng: 106.7, accuracy_m: 10 };
        const r = await m.update_customer_coords(arg);
        assert.equal(r.ok, false);
        assert.equal(r.need_confirm, true);
        assert.ok(r.distance_from_old_m > 5000);
        assert.equal(m._spy.extWrites.length, 0); // KHÔNG ghi

        const r2 = await m.update_customer_coords(Object.assign({}, arg, { confirm: true }));
        assert.equal(r2.ok, true);
        assert.equal(m._spy.extWrites.length, 1);
    });
    it('ghi đúng ext + sys_log có CŨ → MỚI', async () => {
        const ext = { id: 4, customer: 5, lat: 21.0, lng: 105.8, coords_client_uuid: 'old' };
        const m = makeMobile({ ext });
        const r = await m.update_customer_coords({ client_uuid: 'u3', customer: 5, lat: 21.001, lng: 105.801, accuracy_m: 8 });
        assert.equal(r.ok, true);
        assert.ok(r.distance_from_old_m >= 0);
        const w = m._spy.extWrites[0];
        assert.equal(w.id, 4);
        assert.equal(w.lat, 21.001);
        assert.equal(w.coords_source, 'sale_gps');
        assert.equal(w.coords_updated_by, 7);
        assert.equal(w.coords_client_uuid, 'u3');
        // sys_log cũ→mới để tra ngược
        assert.equal(m._spy.logs.length, 1);
        const info = m._spy.logs[0].info;
        assert.deepEqual(info.old, { lat: 21.0, lng: 105.8 });
        assert.deepEqual(info.new, { lat: 21.001, lng: 105.801 });
        assert.equal(m._spy.logs[0].username, 'cvkd1');
    });
    it('idempotent — cùng client_uuid gửi lại → KHÔNG ghi lần 2', async () => {
        const ext = { id: 4, customer: 5, lat: 21.001, lng: 105.801, coords_client_uuid: 'u3' };
        const m = makeMobile({ ext });
        const r = await m.update_customer_coords({ client_uuid: 'u3', customer: 5, lat: 21.001, lng: 105.801, accuracy_m: 8 });
        assert.equal(r.ok, true);
        assert.equal(m._spy.extWrites.length, 0);
        assert.equal(m._spy.logs.length, 0);
    });
    it('KH chưa có toạ độ cũ → ghi thẳng không cần confirm', async () => {
        const m = makeMobile({ ext: { id: 4, customer: 5, lat: null, lng: null }, cust: { address_lat: null, address_lng: null } });
        const r = await m.update_customer_coords(good);
        assert.equal(r.ok, true);
        assert.equal(r.distance_from_old_m, null);
    });
});

/* ===================== BE-3 · rt.visit._capture_customer_latlng → ghi ext ===================== */

describe('toạ độ KH · rt.visit._capture_customer_latlng ghi vào EXT, KHÔNG đụng res_address', () => {
    it('ghi rt_customer_ext (source sale_gps), không gọi res.address.write', async () => {
        const spy = { extWrites: [], addrWrites: [] };
        const models = {
            'rt.customer.ext': {
                first: async () => null,
                upsert_by_customer: async (customer, fields) => {
                    const d = Object.assign({ status: 'active', coords_untrusted: false }, fields, { customer });
                    spy.extWrites.push(d); return Object.assign({ id: 1 }, d);
                },
            },
            'res.address': { write: async (a) => { spy.addrWrites.push(a); return a; } },
        };
        const m = new RtVisit(baseDb(models));
        m.context = { user: { id: 7 } };
        const r = await m._capture_customer_latlng(5, 21.02, 105.85);
        assert.equal(r.updated, true);
        assert.equal(spy.addrWrites.length, 0); // TUYỆT ĐỐI không ghi res_address
        assert.equal(spy.extWrites[0].customer, 5);
        assert.equal(spy.extWrites[0].lat, 21.02);
        assert.equal(spy.extWrites[0].coords_source, 'sale_gps');
    });
    it('thiếu GPS → bỏ qua, không ghi gì', async () => {
        const m = new RtVisit(baseDb({}));
        m.context = { user: { id: 7 } };
        const r = await m._capture_customer_latlng(5, null, null);
        assert.equal(r.updated, false);
    });
});

/* ===================== Regression — reader đi qua ext ===================== */

describe('toạ độ KH · regression các reader chính', () => {
    it('rt.mobile.today_route: điểm lấy toạ độ EXT (ưu tiên) thay vì address', async () => {
        const extModel = {
            search: async () => [{ customer: 115, lat: 9.99, lng: 8.88, coords_source: 'sale_gps' }],
        };
        // dùng RtCustomerExt thật để overlay_coords chạy logic thật
        const realExt = new RtCustomerExt(baseDb({}));
        realExt.search = extModel.search;
        const models = {
            'res.setting': { search: async () => [] },
            'rt.route.assignment': { search: async () => [{ route: 12 }] },
            'rt.route': { search: async () => [{ id: 12, unlimited: true }] },
            'rt.route.line': { search: async () => [{ id: 101, route: 12, customer: 115, weekdays: [], sequence: 1, active: true }] },
            'wh.customer': { search: async () => [{ id: 115, address_raw: 'HN', address_lat: 21.03, address_lng: 105.78 }] },
            'rt.visit': { search: async () => [] },
            'rt.customer.ext': realExt,
        };
        const m = new RtMobile(baseDb(models));
        m.context = { user: { id: 7 } };
        const r = await m.today_route({ date: '2026-06-01' });
        assert.equal(r.points[0].lat, 9.99); // EXT thắng address
        assert.equal(r.points[0].lng, 8.88);
    });
    it('buildPointRows: cột Định vị ưu tiên toạ độ ext', () => {
        const { buildPointRows } = require('../lib/points');
        const [row] = buildPointRows(
            [{ id: 5, code: 'K5', name: 'A', address_lat: 21.03, address_lng: 105.78 }],
            { extByCustomer: { 5: { status: 'active', lat: 10.762622, lng: 106.660172 } } }
        );
        assert.equal(row['Định vị'], '10.762622, 106.660172');
    });
});
