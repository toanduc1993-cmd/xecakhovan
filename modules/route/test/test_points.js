const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { POINT_COLUMNS, buildPointRows, statusLabel, formatVN, formatLatLng } = require('../lib/points');
const RtCustomerExt = require('../models/rt.customer.ext');

const logger = { info() {}, debug() {}, warn() {}, error() {} };
function baseDb(models = {}) {
    return {
        pool: {}, app: { logger, getContext: () => ({}) },
        getModel: (n) => { if (!models[n]) throw new Error('no ' + n); const mm = models[n]; if (!mm.columns) mm.columns = []; if (!mm.tableName) mm.tableName = n.replace(/\./g, '_'); return mm; },
    };
}
function makeExt(models) {
    const m = new RtCustomerExt(baseDb(models));
    m.context = { user: { id: 7 } };
    return m;
}

describe('DMS điểm bán · lib/points', () => {
    it('statusLabel map nhãn', () => {
        assert.equal(statusLabel('active'), 'Đang hoạt động');
        assert.equal(statusLabel('inactive'), 'Ngừng hoạt động');
        assert.equal(statusLabel(''), '');
        assert.equal(statusLabel('vip'), 'vip');
    });
    it('POINT_COLUMNS 21 cột (16 gốc + #9/#11), không có cột công nợ/thanh toán', () => {
        assert.equal(POINT_COLUMNS.length, 21);
        assert.ok(!POINT_COLUMNS.includes('Hạn mức công nợ'));
        assert.ok(!POINT_COLUMNS.includes('Loại thanh toán'));
        for (const c of ['Lần thăm gần nhất', 'Định vị', 'Ngày tạo', 'Cập nhật', 'Người cập nhật']) {
            assert.ok(POINT_COLUMNS.includes(c), 'thiếu cột ' + c);
        }
    });
    it('formatVN giờ VN UTC+7; rỗng/không hợp lệ → ""', () => {
        assert.equal(formatVN('2026-06-17T00:30:00Z'), '17/06/2026 07:30:00');
        assert.equal(formatVN(''), '');
        assert.equal(formatVN(null), '');
        assert.equal(formatVN('bad-date'), '');
    });
    it('formatLatLng "lat, lng" 6 số; thiếu/sai → ""', () => {
        assert.equal(formatLatLng(21.0285, 105.8542), '21.028500, 105.854200');
        assert.equal(formatLatLng(null, 105), '');
        assert.equal(formatLatLng('', ''), '');
        assert.equal(formatLatLng('x', 1), '');
    });
    it('buildPointRows ghép 16 cột + customer id + _ext', () => {
        const cust = { id: 5, code: 'KH001', name: 'Cửa hàng phonshop', contact_number: '09', email: 'a@b.c',
            address_ward: 'Phường Mễ Trì', address_district: 'Nam Từ Liêm', address_province: 'Hà Nội', address_line1: '14 Mễ Trì' };
        const [r] = buildPointRows([cust], {
            extByCustomer: { 5: { customer_type: 'Phân phối', status: 'active', delivery_address: 'Duy Tân', area: 'Cầu Giấy', contact_name: 'Lê Tuấn Anh', contact_title: 'Nhân viên' } },
            groupsByCustomer: { 5: 'mobiWork' },
            routesByCustomer: { 5: 'TUYEN1' },
        });
        POINT_COLUMNS.forEach((c) => assert.ok(c in r, 'thiếu cột ' + c));
        assert.equal(r.customer, 5);
        assert.equal(r['Loại KH'], 'Phân phối');
        assert.equal(r['Trạng thái'], 'Đang hoạt động');
        assert.equal(r['Nhóm KH'], 'mobiWork');
        assert.equal(r['Phường/Xã'], 'Phường Mễ Trì');
        assert.equal(r['Mã tuyến'], 'TUYEN1');
        assert.equal(r['Người liên hệ'], 'Lê Tuấn Anh');
        assert.equal(r._ext.status, 'active');
    });
    it('#9/#11 · cột lịch sử + viếng thăm gần nhất + định vị (có check-in)', () => {
        const cust = { id: 5, code: 'KH1', name: 'A', address_lat: 21.0285, address_lng: 105.8542,
            created_at: '2026-06-01T02:00:00Z', updated_at: '2026-06-10T03:30:00Z' };
        const [r] = buildPointRows([cust], { lastVisitByCustomer: { 5: '2026-06-15T01:15:00Z' } });
        assert.equal(r['Lần thăm gần nhất'], '15/06/2026 08:15:00');
        assert.equal(r['Định vị'], '21.028500, 105.854200');
        assert.equal(r['Ngày tạo'], '01/06/2026 09:00:00');
        assert.equal(r['Cập nhật'], '10/06/2026 10:30:00');
        assert.equal(r['Người cập nhật'], '—');
    });
    it('#11 · KH chưa check-in → "Chưa thăm"; thiếu toạ độ → Định vị rỗng', () => {
        const [r] = buildPointRows([{ id: 9, code: 'KH9', name: 'X' }], {});
        assert.equal(r['Lần thăm gần nhất'], 'Chưa thăm');
        assert.equal(r['Định vị'], '');
    });
    it('KH chưa có ext → cột DMS trống, _ext.status mặc định active', () => {
        const [r] = buildPointRows([{ id: 1, code: 'KH9', name: 'X', address_raw: 'HN' }], {});
        assert.equal(r['Loại KH'], '');
        assert.equal(r['Trạng thái'], '');
        assert.equal(r['Địa chỉ'], 'HN'); // fallback address_raw
        assert.equal(r._ext.status, 'active');
    });
});

describe('DMS điểm bán · rt.customer.ext.points + save', () => {
    it('points ghép trang + total + join ext/group/route (dedup mã tuyến)', async () => {
        const customers = [{ id: 5, code: 'KH001', name: 'A', contact_number: '09', email: 'a@b',
            address_ward: 'Mễ Trì', address_district: 'NTL', address_province: 'HN', address_line1: '14' }];
        const m = makeExt({
            'wh.customer': { search: async () => customers, count: async () => 1 },
            'sale.customer.group.member': { search: async () => [{ customer: 5, customer_group_name: 'mobiWork' }] },
            'rt.route.line': { search: async () => [{ customer: 5, route_code: 'TUYEN1' }, { customer: 5, route_code: 'TUYEN1' }] },
        });
        m.search = async () => [{ customer: 5, customer_type: 'Phân phối', status: 'active' }];
        const res = await m.points({ limit: 50, offset: 0 });
        assert.equal(res.total, 1);
        assert.equal(res.rows.length, 1);
        assert.equal(res.rows[0]['Loại KH'], 'Phân phối');
        assert.equal(res.rows[0]['Nhóm KH'], 'mobiWork');
        assert.equal(res.rows[0]['Mã tuyến'], 'TUYEN1');
    });
    it('#11 · points lấy lần thăm gần nhất (MAX checkin_at) theo lô, order DESC giữ bản ghi đầu', async () => {
        const customers = [{ id: 5, code: 'KH1', name: 'A', address_lat: 21.03, address_lng: 105.85 }];
        const m = makeExt({
            'wh.customer': { search: async () => customers, count: async () => 1 },
            'bt.saleman.checkin': { search: async () => [
                { customer_id: 5, checkin_at: '2026-06-15T01:15:00Z' }, // mới nhất (đã order DESC)
                { customer_id: 5, checkin_at: '2026-06-10T01:00:00Z' },
            ] },
        });
        m.search = async () => [];
        const res = await m.points({});
        assert.equal(res.rows[0]['Lần thăm gần nhất'], '15/06/2026 08:15:00');
        assert.equal(res.rows[0]['Định vị'], '21.030000, 105.850000');
    });
    it('#6 · route_status=unassigned → domain NOT IN tập KH đã gán (dedup)', async () => {
        let captured;
        const m = makeExt({
            'wh.customer': { search: async (d) => { captured = d; return [{ id: 9, code: 'KH9', name: 'X' }]; }, count: async () => 1 },
            'rt.route.line': { search: async () => [{ customer: 5 }, { customer: 5 }, { customer: 7 }] },
        });
        m.search = async () => [];
        const res = await m.points({ route_status: 'unassigned' });
        assert.deepEqual(captured, ['!', ['id', 'IN', [5, 7]]]);
        assert.equal(res.rows.length, 1);
    });
    it('#6 · route_status=assigned → domain IN tập KH đã gán', async () => {
        let captured;
        const m = makeExt({
            'wh.customer': { search: async (d) => { captured = d; return [{ id: 5, code: 'KH5', name: 'A' }]; }, count: async () => 1 },
            'rt.route.line': { search: async () => [{ customer: 5 }, { customer: 7 }] },
        });
        m.search = async () => [];
        await m.points({ route_status: 'assigned' });
        assert.deepEqual(captured, [['id', 'IN', [5, 7]]]);
    });
    it('#6 · assigned mà chưa KH nào gán → rows [] (không query wh.customer)', async () => {
        let called = false;
        const m = makeExt({
            'wh.customer': { search: async () => { called = true; return []; }, count: async () => 0 },
            'rt.route.line': { search: async () => [] },
        });
        m.search = async () => [];
        const res = await m.points({ route_status: 'assigned' });
        assert.deepEqual(res.rows, []);
        assert.equal(res.total, 0);
        assert.equal(called, false);
    });
    it('points rỗng → rows [] total 0', async () => {
        const m = makeExt({ 'wh.customer': { search: async () => [], count: async () => 0 } });
        m.search = async () => [];
        const res = await m.points({});
        assert.deepEqual(res.rows, []);
        assert.equal(res.total, 0);
    });
    it('save upsert: chưa có → tạo (status mặc định active); có rồi → gắn id', async () => {
        const writes = [];
        const m = makeExt({});
        m.first = async () => null;
        m.write = async (a) => { writes.push(a); return Object.assign({ id: a.id || 10 }, a); };
        await m.save({ customer: 5, customer_type: 'Phân phối' });
        assert.equal(writes[0].customer, 5);
        assert.equal(writes[0].status, 'active');
        assert.ok(!('id' in writes[0]));
        m.first = async () => ({ id: 77, customer: 5 });
        await m.save({ customer: 5, area: 'CG' });
        assert.equal(writes[1].id, 77);
    });
    it('save thiếu customer → lỗi', async () => {
        const m = makeExt({});
        await assert.rejects(() => m.save({}), /Thiếu điểm bán/);
    });
});
