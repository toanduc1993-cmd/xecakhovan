const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
    aggregateAttendance, aggregateVisits, summarizeSales,
    weekdayVn, hoursMinutes, photoIdOf, photoUrl,
    VISIT_DETAIL_BASE_COLUMNS, visitDetailColumns, buildVisitDetailRows,
} = require('../lib/reports');
const RtReport = require('../models/rt.report');

describe('E-BE-9 · lib/reports', () => {
    it('aggregateAttendance: ca + phút làm + ngày nghỉ', () => {
        const r = aggregateAttendance([
            { saleman: 7, type: 'shift', worked_minutes: 480 },
            { saleman: 7, type: 'shift', worked_minutes: 420 },
            { saleman: 7, type: 'leave' },
            { saleman: 8, type: 'shift', check_in_at: '2026-06-01T01:00:00Z', check_out_at: '2026-06-01T09:00:00Z' },
        ]);
        const s7 = r.find((x) => x.saleman === 7);
        assert.equal(s7.shifts, 2);
        assert.equal(s7.total_worked_minutes, 900);
        assert.equal(s7.leave_days, 1);
        const s8 = r.find((x) => x.saleman === 8);
        assert.equal(s8.total_worked_minutes, 480); // tính từ in/out khi thiếu worked_minutes
    });
    it('aggregateVisits: done + avg_minutes', () => {
        const r = aggregateVisits([
            { saleman: 7, status: 2, duration_minutes: 10 },
            { saleman: 7, status: 2, duration_minutes: 20 },
            { saleman: 7, status: 1, duration_minutes: 0 },
        ]);
        assert.equal(r[0].visits, 3);
        assert.equal(r[0].done, 2);
        assert.equal(r[0].avg_minutes, 15);
    });
    it('summarizeSales: gom theo created_by', () => {
        const r = summarizeSales([{ created_by: 's7', total_cost: 1000 }, { created_by: 's7', total_cost: 500 }, { created_by: 's8', total_cost: 200 }]);
        assert.equal(r.find((x) => x.saleman === 's7').revenue, 1500);
        assert.equal(r.find((x) => x.saleman === 's7').orders, 2);
    });
});

const logger = { info() {}, debug() {}, warn() {}, error() {} };
function makeReport(models) {
    const db = { pool: {}, app: { logger, getContext: () => ({}) }, getModel: (n) => { if (!models[n]) throw new Error('no ' + n); const mm = models[n]; if (!mm.columns) mm.columns = []; if (!mm.tableName) mm.tableName = n.replace(/\./g, '_'); return mm; } };
    const m = new RtReport(db);
    m.context = { user: { id: 7 } };
    return m;
}

describe('E-BE-9 · rt.report methods', () => {
    it('attendance gom dữ liệu rt.attendance theo kỳ', async () => {
        const m = makeReport({ 'rt.attendance': { search: async () => [{ saleman: 7, type: 'shift', worked_minutes: 480 }] } });
        const r = await m.attendance({ from: '2026-06-01', to: '2026-06-30' });
        assert.equal(r[0].shifts, 1);
    });
    it('visits gom dữ liệu rt.visit', async () => {
        const m = makeReport({ 'rt.visit': { search: async () => [{ saleman: 7, status: 2, duration_minutes: 12 }] } });
        const r = await m.visits({});
        assert.equal(r[0].done, 1);
    });
    it('sales soft-fail khi thiếu sale.order → []', async () => {
        const m = makeReport({});
        const r = await m.sales({});
        assert.deepEqual(r, []);
    });
    it('stock trả rỗng GĐ1', async () => {
        const m = makeReport({});
        assert.deepEqual(await m.stock(), []);
    });
    it('visit_detail gom visit + ảnh trưng bày + nhóm KH', async () => {
        const m = makeReport({
            'rt.visit': { search: async () => [{
                id: 10, customer: 99, saleman: 7, saleman_name: 'A', customer_code: 'KH1', customer_name: 'KH Một',
                customer_contact_number: '09', customer_address_raw: 'HN',
                checkin_at: '2026-06-01T01:00:00Z', checkout_at: '2026-06-01T01:30:00Z',
                duration_minutes: 30, checkin_photo: 'rt/ci.jpg',
            }] },
            'rt.visit.step': { search: async () => [{ visit: 10, step: 'display_photo', photos: ['rt/d1.jpg', { file_id: 'rt/d2.jpg' }] }] },
            'sale.customer.group.member': { search: async () => [{ customer: 99, customer_group_name: 'Rượu' }] },
            'user': { search: async () => [{ id: 7, party_id: 70 }] },
            'wh.storer.user': { search: async () => [{ party: 70, storer_name: 'VNPOST' }] },
        });
        const rows = await m.visit_detail({ from: '2026-06-01', to: '2026-06-30', photo_base: 'http://h' });
        assert.equal(rows.length, 1);
        assert.equal(rows[0]['Mã KH'], 'KH1');
        assert.equal(rows[0]['Chủ hàng'], 'VNPOST');
        assert.equal(rows[0]['Nhóm KH'], 'Rượu');
        assert.equal(rows[0]['Số giờ'], '0:30');
        assert.equal(rows[0]['Ảnh 1'], 'http://h/rt/ci.jpg');
        assert.equal(rows[0]['Ảnh 2'], 'http://h/rt/d1.jpg');
        assert.equal(rows[0]['Ảnh 3'], 'http://h/rt/d2.jpg');
    });
    it('visit_detail rỗng → trả [] (không truy vấn phụ)', async () => {
        const m = makeReport({ 'rt.visit': { search: async () => [] } });
        assert.deepEqual(await m.visit_detail({}), []);
    });
    it('visit_detail soft-fail nhóm KH khi thiếu model', async () => {
        const m = makeReport({
            'rt.visit': { search: async () => [{ id: 1, customer: 5, saleman_name: 'A', checkin_at: '2026-06-01T01:00:00Z' }] },
            'rt.visit.step': { search: async () => [] },
            // không có sale.customer.group.member → _customer_groups soft-fail
            // không có user / wh.storer.user → _saleman_owners soft-fail
        });
        const rows = await m.visit_detail({});
        assert.equal(rows[0]['Nhóm KH'], '');
        assert.equal(rows[0]['Chủ hàng'], '');
    });
    it('visit_detail: 1 NVKD nhiều chủ hàng → liệt kê, sale khác chủ hàng không lẫn', async () => {
        const m = makeReport({
            'rt.visit': { search: async () => [
                { id: 1, customer: 5, saleman: 7, saleman_name: 'A', checkin_at: '2026-06-01T01:00:00Z' },
                { id: 2, customer: 6, saleman: 8, saleman_name: 'B', checkin_at: '2026-06-01T02:00:00Z' },
            ] },
            'rt.visit.step': { search: async () => [] },
            'sale.customer.group.member': { search: async () => [] },
            'user': { search: async () => [{ id: 7, party_id: 70 }, { id: 8, party_id: 80 }] },
            'wh.storer.user': { search: async () => [
                { party: 70, storer_name: 'VNPOST' },
                { party: 70, storer_name: 'Liberico' },
                { party: 70, storer_name: 'VNPOST' }, // bản ghi trùng ở bảng cũ → không lặp tên
                { party: 80, storer_name: 'MRO' },
            ] },
        });
        const rows = await m.visit_detail({});
        assert.equal(rows[0]['Chủ hàng'], 'VNPOST, Liberico');
        assert.equal(rows[1]['Chủ hàng'], 'MRO');
    });
    it('visit_detail: NVKD chưa gán chủ hàng → cột rỗng', async () => {
        const m = makeReport({
            'rt.visit': { search: async () => [{ id: 1, customer: 5, saleman: 9, saleman_name: 'C', checkin_at: '2026-06-01T01:00:00Z' }] },
            'rt.visit.step': { search: async () => [] },
            'sale.customer.group.member': { search: async () => [] },
            'user': { search: async () => [{ id: 9, party_id: 90 }] },
            'wh.storer.user': { search: async () => [] },
        });
        const rows = await m.visit_detail({});
        assert.equal(rows[0]['Chủ hàng'], '');
    });
});

describe('E-BE-9 · báo cáo chi tiết viếng thăm — helper', () => {
    it('weekdayVn map đúng kiểu VN', () => {
        assert.equal(weekdayVn('2026-06-01'), 'T2'); // 01/06/2026 là thứ Hai
        assert.equal(weekdayVn('2026-06-07'), 'CN');
        assert.equal(weekdayVn(null), '');
        assert.equal(weekdayVn('không-phải-ngày'), '');
    });
    it('hoursMinutes định dạng H:MM', () => {
        assert.equal(hoursMinutes(13), '0:13');
        assert.equal(hoursMinutes(130), '2:10');
        assert.equal(hoursMinutes(0), '0:00');
        assert.equal(hoursMinutes(null), '');
        assert.equal(hoursMinutes(-5), '');
    });
    it('photoIdOf chấp nhận string lẫn object', () => {
        assert.equal(photoIdOf('rt/2026/06/1.jpg'), 'rt/2026/06/1.jpg');
        assert.equal(photoIdOf({ file_id: 'a.jpg' }), 'a.jpg');
        assert.equal(photoIdOf({ url: 'http://x/a.jpg' }), 'http://x/a.jpg');
        assert.equal(photoIdOf(null), '');
    });
    it('photoUrl ghép base + file_id, giữ nguyên URL tuyệt đối', () => {
        assert.equal(photoUrl('http://h', 'rt/a.jpg'), 'http://h/rt/a.jpg');
        assert.equal(photoUrl('http://h/', '/rt/a.jpg'), 'http://h/rt/a.jpg');
        assert.equal(photoUrl('http://h', 'https://cdn/a.jpg'), 'https://cdn/a.jpg');
        assert.equal(photoUrl('', 'rt/a.jpg'), 'rt/a.jpg');
        assert.equal(photoUrl('http://h', ''), '');
    });
});

describe('E-BE-9 · buildVisitDetailRows', () => {
    const visit = {
        id: 10, customer: 99,
        saleman_name: 'Ngô Thị Vân Anh',
        customer_code: 'HNO_03567', customer_name: 'Tạp hóa chị Hương',
        customer_contact_number: '0376126848',
        customer_address_raw: 'Số 5 ngõ 113 Yên Hòa, Cầu Giấy, Hà Nội',
        checkin_at: '2026-06-01T01:09:00Z', checkout_at: '2026-06-01T01:22:00Z',
        duration_minutes: 13, checkin_photo: 'rt/2026/06/ci.jpg',
        checkin_lat: 21.02, checkin_lng: 105.79,
    };
    it('dòng gồm đủ 13 cột gốc + mảng photos (không có Loại KH/Liên hệ)', () => {
        const [r] = buildVisitDetailRows([visit], {});
        for (const c of VISIT_DETAIL_BASE_COLUMNS) assert.ok(c in r, `thiếu cột ${c}`);
        assert.ok(Array.isArray(r.photos));
        assert.ok(!('Loại KH' in r) && !('Liên hệ' in r));
    });
    it('điền trường KH + check-in/out + số giờ', () => {
        const [r] = buildVisitDetailRows([visit], { photoBase: 'http://h' });
        assert.equal(r['STT'], 1);
        assert.equal(r['Nhân viên'], 'Ngô Thị Vân Anh');
        assert.equal(r['Chủ hàng'], '');
        assert.equal(r['Mã KH'], 'HNO_03567');
        assert.equal(r['SĐT'], '0376126848');
        assert.equal(r['Số giờ'], '0:13');
        assert.equal(r['Ảnh 1'], 'http://h/rt/2026/06/ci.jpg');
    });
    it('giờ Check in/out + Ngày/Thứ hiển thị theo GMT+7 (không lệch về UTC)', () => {
        // checkin 01:09Z / checkout 01:22Z → GMT+7 = 08:09 / 08:22, ngày 01/06/2026 (T2).
        const [r] = buildVisitDetailRows([visit], {});
        assert.equal(r['Check in'], '08:09');
        assert.equal(r['Check out'], '08:22');
        assert.equal(r['Ngày'], '01/06/2026');
        assert.equal(r['Thứ'], 'T2');
        // Lượt cuối ngày theo GMT+7: 20:00Z = 03:00 hôm sau → phải sang ngày/thứ kế.
        const late = { ...visit, checkin_at: '2026-06-01T20:00:00Z' };
        const [rl] = buildVisitDetailRows([late], {});
        assert.equal(rl['Check in'], '03:00');
        assert.equal(rl['Ngày'], '02/06/2026');
        assert.equal(rl['Thứ'], 'T3');
    });
    it('Chủ hàng lấy theo ownersBySaleman của NVKD', () => {
        const [r] = buildVisitDetailRows([{ ...visit, saleman: 7 }], { ownersBySaleman: { 7: 'VNPOST, Liberico' } });
        assert.equal(r['Chủ hàng'], 'VNPOST, Liberico');
        const [other] = buildVisitDetailRows([{ ...visit, saleman: 8 }], { ownersBySaleman: { 7: 'VNPOST' } });
        assert.equal(other['Chủ hàng'], '');
    });
    it('Nhóm KH lấy theo groupsByCustomer; ảnh trưng bày nối sau ảnh check-in', () => {
        const [r] = buildVisitDetailRows([visit], {
            groupsByCustomer: { 99: 'Rượu - Bán hàng trực tiếp' },
            displayPhotosByVisit: { 10: ['rt/d1.jpg', { file_id: 'rt/d2.jpg' }] },
            photoBase: 'http://h',
        });
        assert.equal(r['Nhóm KH'], 'Rượu - Bán hàng trực tiếp');
        assert.deepEqual(r.photos, ['http://h/rt/2026/06/ci.jpg', 'http://h/rt/d1.jpg', 'http://h/rt/d2.jpg']);
        assert.equal(r['Ảnh 2'], 'http://h/rt/d1.jpg');
        assert.equal(r['Ảnh 3'], 'http://h/rt/d2.jpg');
        assert.ok(!r['Ảnh 4']);
    });
    it('KHÔNG giới hạn 4 ảnh: check-in + 4 ảnh trưng bày → đủ 5 ảnh', () => {
        const [r] = buildVisitDetailRows([visit], {
            displayPhotosByVisit: { 10: ['rt/d1.jpg', 'rt/d2.jpg', 'rt/d3.jpg', 'rt/d4.jpg'] },
            photoBase: 'http://h',
        });
        assert.equal(r.photos.length, 5);
        assert.equal(r['Ảnh 5'], 'http://h/rt/d4.jpg');
        // Cột Excel phải mở rộng tới Ảnh 5.
        const cols = visitDetailColumns([r]);
        assert.ok(cols.includes('Ảnh 5'));
        assert.equal(cols[cols.length - 1], 'Ảnh 5');
    });
    it('visitDetailColumns: không ảnh → chỉ 13 cột gốc', () => {
        const rows = buildVisitDetailRows([{ ...visit, checkin_photo: null }], {});
        assert.deepEqual(visitDetailColumns(rows), VISIT_DETAIL_BASE_COLUMNS);
    });
    it('Địa chỉ checkin: ưu tiên meta.checkin_address, fallback toạ độ', () => {
        const [withMeta] = buildVisitDetailRows([{ ...visit, meta: { checkin_address: '16/113 Yên Hòa' } }], {});
        assert.equal(withMeta['Địa chỉ checkin'], '16/113 Yên Hòa');
        const [fallback] = buildVisitDetailRows([visit], {});
        assert.equal(fallback['Địa chỉ checkin'], '21.02, 105.79');
    });
});
