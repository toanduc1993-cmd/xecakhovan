const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { POINT_COLUMNS, buildPointRows, statusLabel } = require('../lib/points');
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
    it('POINT_COLUMNS 16 cột, không có cột công nợ/thanh toán', () => {
        assert.equal(POINT_COLUMNS.length, 16);
        assert.ok(!POINT_COLUMNS.includes('Hạn mức công nợ'));
        assert.ok(!POINT_COLUMNS.includes('Loại thanh toán'));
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
