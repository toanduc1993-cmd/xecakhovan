const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { POINT_COLUMNS, buildPointRows, statusLabel, formatVN, formatLatLng,
    splitCustomerFields, buildHistoryRows, buildEditDiff } = require('../lib/points');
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
    it('POINT_COLUMNS 23 cột (16 gốc + #9/#11 + C2 loại điểm bán/mã VNPOST), không có cột công nợ/thanh toán', () => {
        assert.equal(POINT_COLUMNS.length, 23);
        assert.ok(POINT_COLUMNS.includes('Loại điểm bán') && POINT_COLUMNS.includes('Mã điểm VNPOST'));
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

describe('DMS panel chi tiết · splitCustomerFields (#19/#20)', () => {
    it('tách trường chung → general, trường đi tuyến → ext; chỉ lấy khoá có mặt', () => {
        const { general, ext } = splitCustomerFields({
            name: 'Cửa hàng A', contact_number: '0900', email: 'a@b.c', tax_code: '123',
            customer_type: 'Phân phối', status: 'inactive', area: 'CG',
            contact_name: 'Anh', contact_title: 'NV', delivery_address: 'Duy Tân',
        });
        assert.deepEqual(general, { name: 'Cửa hàng A', contact_number: '0900', email: 'a@b.c', tax_code: '123' });
        assert.deepEqual(ext, { customer_type: 'Phân phối', status: 'inactive', area: 'CG', contact_name: 'Anh', contact_title: 'NV', delivery_address: 'Duy Tân' });
    });
    it('khoá không gửi không bị bịa; khoá lạ bị bỏ', () => {
        const { general, ext } = splitCustomerFields({ name: 'X', foo: 1, customer: 5 });
        assert.deepEqual(general, { name: 'X' });
        assert.deepEqual(ext, {});
    });
    it('payload rỗng/null → general/ext rỗng', () => {
        assert.deepEqual(splitCustomerFields(null), { general: {}, ext: {} });
        assert.deepEqual(splitCustomerFields({}), { general: {}, ext: {} });
    });
});

describe('DMS panel chi tiết · buildHistoryRows (tái dựng cũ→mới)', () => {
    it('tạo mới → action Khởi tạo, old rỗng; cập nhật sau suy cũ→mới từ snapshot', () => {
        const logs = [
            { id: 1, username: 'admin', action: 'tạo mới', created_at: '2026-06-01T02:00:00Z', info: { name: 'A', contact_number: '0900' } },
            { id: 2, username: 'asm', action: 'cập nhật', created_at: '2026-06-05T03:00:00Z', info: { contact_number: '0911' } },
            { id: 3, username: 'asm', action: 'cập nhật', created_at: '2026-06-06T03:00:00Z', info: { status: 'inactive' } },
        ];
        const rows = buildHistoryRows(logs);
        assert.equal(rows.length, 3);
        // mới nhất lên đầu
        assert.equal(rows[0].action, 'Cập nhật');
        assert.deepEqual(rows[0].changes, [{ field: 'status', label: 'Trạng thái', old: '', new: 'Ngừng hoạt động' }]);
        assert.deepEqual(rows[1].changes, [{ field: 'contact_number', label: 'SĐT', old: '0900', new: '0911' }]);
        assert.equal(rows[2].action, 'Khởi tạo');
        assert.equal(rows[2].changes.find((c) => c.field === 'name').old, '');
        assert.equal(rows[2].time, '01/06/2026 09:00:00');
    });
    it('bỏ qua bản ghi cập nhật không đổi gì; field lạ trong info bị lờ', () => {
        const logs = [
            { id: 1, username: 'a', action: 'tạo mới', created_at: '2026-06-01T00:00:00Z', info: { name: 'A' } },
            { id: 2, username: 'a', action: 'cập nhật', created_at: '2026-06-02T00:00:00Z', info: { name: 'A', id: 9, code: 'KH1' } },
        ];
        const rows = buildHistoryRows(logs);
        assert.equal(rows.length, 1); // chỉ còn bản tạo mới
        assert.equal(rows[0].action, 'Khởi tạo');
    });
    it('làm giàu người gửi (sale) khi cập nhật trùng người duyệt + thời điểm', () => {
        const logs = [
            { id: 1, username: 'asm', action: 'cập nhật', created_at: '2026-06-05T03:00:00Z', info: { contact_number: '0911' } },
        ];
        const edits = [{ approver: 'asm', saleman_name: 'CVKD Bình', approved_at: '2026-06-05T03:00:02Z' }];
        const rows = buildHistoryRows(logs, edits);
        assert.equal(rows[0].sender, 'CVKD Bình');
        assert.equal(rows[0].user, 'asm');
    });
    it('không khớp thời điểm (>5s) → không gắn người gửi', () => {
        const logs = [{ id: 1, username: 'asm', action: 'cập nhật', created_at: '2026-06-05T03:00:00Z', info: { area: 'CG' } }];
        const edits = [{ approver: 'asm', saleman_name: 'X', approved_at: '2026-06-05T03:01:00Z' }];
        assert.equal(buildHistoryRows(logs, edits)[0].sender, null);
    });
    it('logs rỗng → []', () => {
        assert.deepEqual(buildHistoryRows([]), []);
        assert.deepEqual(buildHistoryRows(null), []);
    });
});

describe('DMS panel chi tiết · rt.customer.ext.save_full', () => {
    it('ghi đúng nơi: trường chung → wh.customer, trường đi tuyến → ext (upsert)', async () => {
        const whWrites = []; const extWrites = [];
        const m = makeExt({ 'wh.customer': { first: async () => null, write: async (a) => { whWrites.push(a); return { id: a.id }; } } });
        m.first = async () => null; // chưa có ext
        m._customer_segment = async () => 'N1'; // gói gộp C: KH đã có phân khúc
        m.write = async (a) => { extWrites.push(a); return { id: 10 }; };
        const res = await m.save_full({ customer: 5, name: 'Cửa hàng A', contact_number: '0900', area: 'CG', status: 'inactive', contact_name: 'Chủ quán' });
        assert.deepEqual(res, { customer: 5 });
        assert.equal(whWrites[0].id, 5);
        assert.equal(whWrites[0].name, 'Cửa hàng A');
        assert.ok(!('area' in whWrites[0]), 'trường đi tuyến không lọt vào wh.customer');
        assert.equal(extWrites[0].area, 'CG');
        assert.equal(extWrites[0].status, 'inactive');
        assert.equal(extWrites[0].customer, 5);
    });
    it('chặn trùng SĐT với KH khác', async () => {
        const m = makeExt({ 'wh.customer': { first: async () => ({ id: 9, code: 'KH9', name: 'B' }), write: async () => ({}) } });
        m.first = async () => ({ id: 7, customer: 5, contact_name: 'Chủ quán' }); m.write = async () => ({});
        m._customer_segment = async () => 'N1';
        await assert.rejects(() => m.save_full({ customer: 5, contact_number: '0900' }), /Trùng SĐT/);
    });
    it('chỉ gửi trường đi tuyến → KHÔNG gọi wh.customer.write', async () => {
        let whCalled = false;
        const m = makeExt({ 'wh.customer': { first: async () => null, write: async () => { whCalled = true; return {}; } } });
        m._customer_segment = async () => 'N1';
        m.first = async () => ({ id: 77, customer: 5, status: 'active', contact_name: 'Chủ quán' });
        const extWrites = []; m.write = async (a) => { extWrites.push(a); return { id: 77 }; };
        await m.save_full({ customer: 5, area: 'Tây Hồ' });
        assert.equal(whCalled, false);
        assert.equal(extWrites[0].id, 77);
        assert.equal(extWrites[0].area, 'Tây Hồ');
    });
    it('thiếu customer → lỗi', async () => {
        const m = makeExt({});
        await assert.rejects(() => m.save_full({}), /Thiếu điểm bán/);
    });
});

describe('DMS panel chi tiết · rt.customer.ext.detail', () => {
    it('gộp wh.customer + ext + nhóm + tuyến + viếng thăm; toạ độ từ res.address', async () => {
        const cust = { id: 5, code: 'KH001', name: 'A', email: 'a@b', contact_number: '09',
            address_ward: 'Mễ Trì', address_district: 'NTL', address_province: 'HN', address_line1: '14', address_lat: 20, address_lng: 100,
            created_at: '2026-06-01T00:00:00Z' };
        const m = makeExt({
            'wh.customer': { search: async () => [cust] },
            'sale.customer.group.member': { search: async () => [{ customer: 5, customer_group_name: 'mobiWork' }] },
            'rt.route.line': { search: async () => [{ id: 1, customer: 5, route: 10, weekdays: [2], active: true }] },
            'rt.route': { search: async () => [{ id: 10, code: 'TUYEN1', name: 'Tuyến 1', unlimited: false, visit_weekdays: [] }] },
            'rt.route.assignment': { search: async () => [{ route: 10, saleman: 7, from_date: null, to_date: null }] },
            'user': { search: async () => [{ id: 7, name: 'NV Bình' }] },
            'bt.saleman.checkin': { search: async () => [{ customer_id: 5, checkin_at: '2026-06-15T01:00:00Z', saleman_id_name: 'NV Bình', checkin_type: 'customer' }] },
        });
        m.first = async () => ({ id: 3, customer: 5, customer_type: 'Phân phối', status: 'active', area: 'CG' });
        const d = await m.detail({ customer: 5 });
        assert.equal(d.customer.code, 'KH001');
        assert.equal(d.customer.lat, 20); // toạ độ từ res.address
        assert.equal(d.customer.address.ward, 'Mễ Trì');
        assert.equal(d.ext.customer_type, 'Phân phối');
        assert.equal(d.groups, 'mobiWork');
        assert.equal(d.routes.length, 1); // rt.* là nguồn duy nhất (không còn dòng bt_saleman_route)
        assert.equal(d.routes[0].name, 'Tuyến 1');
        assert.equal(d.routes[0].staff, 'NV Bình');
        assert.equal(d.routes[0].day_of_week, 2);
        assert.equal(d.visits.length, 1);
        assert.equal(d.visits[0].staff, 'NV Bình');
    });
    it('toạ độ fallback về res.address khi KH không có lat/lng', async () => {
        const m = makeExt({
            'wh.customer': { search: async () => [{ id: 5, code: 'K', name: 'A', address_lat: 20, address_lng: 100 }] },
            'sale.customer.group.member': { search: async () => [] },
            'rt.route.line': { search: async () => [] },
            'bt.saleman.checkin': { search: async () => [] },
        });
        m.first = async () => null;
        const d = await m.detail({ customer: 5 });
        assert.equal(d.customer.lat, 20);
        assert.equal(d.ext.status, 'active'); // mặc định khi chưa có ext
    });
    it('không tìm thấy KH → lỗi', async () => {
        const m = makeExt({ 'wh.customer': { search: async () => [] } });
        await assert.rejects(() => m.detail({ customer: 999 }), /Không tìm thấy/);
    });
});

describe('DMS panel chi tiết · rt.customer.ext.history', () => {
    it('gộp log wh.customer (objectid=customer) + ext (objectid=ext.id), dựng cũ→mới + người gửi', async () => {
        const m = makeExt({
            'sys.log': { search: async (d) => {
                const cat = d.find((x) => Array.isArray(x) && x[0] === 'category')[2];
                if (cat === 'wh.customer') return [
                    { id: 1, username: 'admin', action: 'tạo mới', created_at: '2026-06-01T00:00:00Z', info: { name: 'A', contact_number: '0900' } },
                    { id: 2, username: 'asm', action: 'cập nhật', created_at: '2026-06-05T03:00:00Z', info: { contact_number: '0911' } },
                ];
                return [{ id: 3, username: 'admin', action: 'cập nhật', created_at: '2026-06-02T00:00:00Z', info: { area: 'CG' } }];
            } },
            'rt.customer.draft': { search: async () => [{ id: 8, approver: 11, saleman: 22, updated_at: '2026-06-05T03:00:01Z', license_data: { edit_for: 5 } }] },
            'user': { search: async () => [{ id: 11, username: 'asm', name: 'ASM Hà' }, { id: 22, username: 'cvkd', name: 'CVKD Bình' }] },
        });
        m.first = async () => ({ id: 3, customer: 5 }); // ext tồn tại → query thêm log ext
        const res = await m.history({ customer: 5 });
        const rows = res.rows;
        // 3 log: tạo mới, sửa SĐT (asm, có người gửi), sửa area → mới nhất trước
        assert.equal(rows.length, 3);
        const phoneRow = rows.find((r) => r.changes.some((c) => c.field === 'contact_number'));
        assert.equal(phoneRow.changes[0].old, '0900');
        assert.equal(phoneRow.changes[0].new, '0911');
        assert.equal(phoneRow.sender, 'CVKD Bình'); // làm giàu người gửi
    });
    it('thiếu customer → lỗi', async () => {
        const m = makeExt({});
        await assert.rejects(() => m.history({}), /Thiếu điểm bán/);
    });
});

describe('DMS duyệt sửa KH · buildEditDiff (cũ → mới)', () => {
    it('chỉ liệt kê trường thực sự đổi, kèm nhãn + cũ/mới; status đổi mã→nhãn', () => {
        const current = { name: 'Tạp hóa A', contact_number: '0900', area: 'CG', status: 'active' };
        const changes = { name: 'Tạp hóa A mở rộng', contact_number: '0900', area: 'Cộng Hòa', status: 'inactive' };
        const diff = buildEditDiff(changes, current);
        // contact_number không đổi → bỏ; còn name, area, status
        assert.equal(diff.length, 3);
        const byField = Object.fromEntries(diff.map((d) => [d.field, d]));
        assert.deepEqual(
            { label: byField.name.label, old: byField.name.old, new: byField.name.new },
            { label: 'Tên', old: 'Tạp hóa A', new: 'Tạp hóa A mở rộng' }
        );
        assert.equal(byField.area.label, 'Khu vực');
        assert.equal(byField.status.old, 'Đang hoạt động'); // mã → nhãn
        assert.equal(byField.status.new, 'Ngừng hoạt động');
        assert.ok(!byField.contact_number);
    });
    it('giá trị cũ rỗng (KH chưa có) → old = "", new hiển thị', () => {
        const diff = buildEditDiff({ delivery_address: 'Kho B' }, {});
        assert.equal(diff.length, 1);
        assert.equal(diff[0].old, '');
        assert.equal(diff[0].new, 'Kho B');
        assert.equal(diff[0].label, 'Địa chỉ giao hàng');
    });
    it('changes rỗng hoặc không trường nào trong FIELD_LABELS → []', () => {
        assert.deepEqual(buildEditDiff({}, { name: 'X' }), []);
        assert.deepEqual(buildEditDiff({ unknown_field: 1 }, {}), []);
    });
});

describe('import_points · dryRun (xem trước, không ghi)', () => {
    function makeExtDry(existingByCode, spy) {
        const m = makeExt({
            'wh.customer': {
                first: async (d) => existingByCode[d[0][2]] || null,
                write: async (a) => { spy.custWrites.push(a); return { id: 99 }; },
            },
            'res.address': { find_or_create: async () => { spy.addrWrites.push(1); return { id: 5 }; } },
            'sale.customer.group': { first: async () => ({ id: 3 }), write: async () => { spy.groupWrites.push(1); return { id: 3 }; } },
        });
        m.pool = { query: async () => ({ rows: [] }) }; // provinces rỗng
        m.write = async (a) => { spy.extWrites.push(a); return { id: 1 }; };
        return m;
    }

    it('phân loại tạo/trùng/thiếu-mã, KHÔNG ghi gì (kể cả nhóm DMS)', async () => {
        const spy = { custWrites: [], addrWrites: [], groupWrites: [], extWrites: [] };
        const m = makeExtDry({ KH001: { id: 1, code: 'KH001' } }, spy);
        const rows = [
            { code: 'KH001', name: 'Đã có' },   // trùng mã → skip
            { code: 'KH999', name: 'Mới' },      // mới → create (thiếu địa chỉ hành chính)
            { code: '', name: 'Rác' },           // thiếu mã → invalid
        ];
        const r = await m.import_points({ rows, dryRun: true });
        assert.equal(r.dryRun, true);
        assert.equal(r.summary.create, 1);
        assert.equal(r.summary.skip, 1);
        assert.equal(r.summary.invalid, 1);
        assert.equal(r.preview.length, 3);
        const byCode = {};
        for (const p of r.preview) byCode[p.code || '(rỗng)'] = p.status;
        assert.equal(byCode.KH001, 'skip');
        assert.equal(byCode.KH999, 'create');
        assert.equal(byCode['(rỗng)'], 'invalid');
        // KHÔNG được ghi bất cứ thứ gì ở chế độ xem trước
        assert.equal(spy.custWrites.length, 0);
        assert.equal(spy.extWrites.length, 0);
        assert.equal(spy.addrWrites.length, 0);
        assert.equal(spy.groupWrites.length, 0);
    });
});
