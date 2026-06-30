const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { mapRecord, parseStatus, normalizeAdmin, HEADER_MAP, REQUIRED_HEADERS } = require('../lib/import_points');

describe('import_points · normalizeAdmin', () => {
    it('bỏ prefix hành chính + bỏ dấu + lowercase', () => {
        assert.equal(normalizeAdmin('Thành phố Hà Nội'), 'ha noi');
        assert.equal(normalizeAdmin('Phường Mễ Trì'), 'me tri');
        assert.equal(normalizeAdmin('Quận Nam Từ Liêm'), 'nam tu liem');
        assert.equal(normalizeAdmin('Tỉnh Phú Thọ'), 'phu tho');
        assert.equal(normalizeAdmin('Phú Thọ'), 'phu tho');
        assert.equal(normalizeAdmin('Xã Tân Lập'), 'tan lap');
    });
    it('rỗng → rỗng', () => {
        assert.equal(normalizeAdmin(''), '');
        assert.equal(normalizeAdmin(null), '');
    });
});

describe('import_points · parseStatus', () => {
    it('map trạng thái DMS → mã', () => {
        assert.equal(parseStatus('Đang hoạt động'), 'active');
        assert.equal(parseStatus('Ngừng hoạt động'), 'inactive');
        assert.equal(parseStatus('Tạm ngừng'), 'inactive');
    });
    it('không rõ → active (mặc định)', () => {
        assert.equal(parseStatus(''), 'active');
        assert.equal(parseStatus('Linh tinh'), 'active');
    });
});

describe('import_points · mapRecord', () => {
    const row = {
        'Mã khách hàng': 'KH001', 'Khách hàng': 'Cửa hàng phonshop', 'Nhóm khách hàng': 'mobiWork',
        'Loại khách hàng': 'Phân phối', 'Trạng thái': 'Đang hoạt động', 'Hạn mức công nợ': '10000000',
        'Loại thanh toán': 'Gối đầu 10 đơn;10', 'Hình thức thanh toán': 'Tiền mặt',
        'Phường/Xã': 'Phường Mễ Trì', 'Quận/Huyện': 'Quận Nam Từ Liêm', 'Tỉnh/Thành phố': 'Thành phố Hà Nội',
        'Địa chỉ': '14 Phường Mễ Trì', 'Địa chỉ giao hàng': 'Duy Tân', 'Khu vực': 'Cầu Giấy',
        'Người liên hệ': 'Lê Tuấn Anh', 'Chức vụ': 'Nhân viên', 'SĐT': '0987654321',
        'Email': 'leoanh@gmail.com', 'Mã tuyến': 'Mã 1',
    };
    it('map đủ trường điểm bán + chuẩn hoá trạng thái', () => {
        const r = mapRecord(row);
        assert.equal(r.code, 'KH001');
        assert.equal(r.name, 'Cửa hàng phonshop');
        assert.equal(r.contact_number, '0987654321');
        assert.equal(r.email, 'leoanh@gmail.com');
        assert.equal(r.customer_type, 'Phân phối');
        assert.equal(r.status, 'active');
        assert.equal(r.delivery_address, 'Duy Tân');
        assert.equal(r.area, 'Cầu Giấy');
        assert.equal(r.contact_name, 'Lê Tuấn Anh');
        assert.equal(r.contact_title, 'Nhân viên');
        assert.equal(r.line1, '14 Phường Mễ Trì');
        assert.equal(r.province, 'Thành phố Hà Nội');
        assert.equal(r.ward, 'Phường Mễ Trì');
    });
    it('3 cột không hiển thị → lưu meta.dms_import', () => {
        const r = mapRecord(row);
        assert.deepEqual(r.meta, { dms_import: { credit_limit: 10000000, payment_type: 'Gối đầu 10 đơn;10', payment_method: 'Tiền mặt' } });
    });
    it('KHÔNG import cột Nhóm khách hàng / Mã tuyến', () => {
        assert.ok(!('Nhóm khách hàng' in HEADER_MAP));
        assert.ok(!('Mã tuyến' in HEADER_MAP));
        const r = mapRecord(row);
        assert.ok(!('group' in r) && !('route' in r));
    });
    it('thiếu Mã KH → null (bỏ qua dòng)', () => {
        assert.equal(mapRecord({ 'Khách hàng': 'X' }), null);
        assert.equal(mapRecord({ 'Mã khách hàng': '  ' }), null);
    });
    it('không có cột meta → meta null', () => {
        const r = mapRecord({ 'Mã khách hàng': 'KH9', 'Khách hàng': 'Y' });
        assert.equal(r.meta, null);
    });
    it('REQUIRED_HEADERS gồm Mã KH + Khách hàng', () => {
        assert.deepEqual(REQUIRED_HEADERS, ['Mã khách hàng', 'Khách hàng']);
    });
});
