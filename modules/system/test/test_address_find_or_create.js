/**
 * res.address.find_or_create() — tìm địa chỉ khớp chính xác (cùng phường/xã + cùng line1),
 * chưa có thì tạo mới; kèm ghi toạ độ khi caller khai lat/lng.
 *
 * Toạ độ nằm trên bản ghi địa chỉ, mà bản ghi này DÙNG CHUNG cho mọi đối tượng cùng
 * (phường/xã + số nhà). Nên hai vế phải cùng đúng, test cả hai:
 *   - caller CÓ khai toạ độ → ghi (tạo mới ghi 1 lần cùng lúc, bản ghi cũ thì cập nhật);
 *   - caller KHÔNG khai → tuyệt đối không đụng toạ độ cũ. Vế này giữ nguyên hành vi cho
 *     các caller sẵn có (rt.customer.ext.import_points, scripts/import_customer_address.js)
 *     vốn chỉ truyền {ward_id, line1} — chúng cố tình KHÔNG ghi toạ độ vào res_address.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const Address = require('../../../core/db/models/res.address');

/** Address giả: không chạm Postgres, chỉ ghi lại lời gọi write(). */
function makeAddress({ existing = null } = {}) {
    const a = Object.create(Address.prototype);
    const calls = { write: [] };
    a.first = async () => existing;
    a.write = async (data) => { calls.write.push(data); return { id: data.id || 900 }; };
    a.db = {
        getModel: (n) => {
            if (n !== 'res.address.entity') throw new Error('no ' + n);
            // 11393 = xã nằm thẳng dưới tỉnh 1 (mô hình 2 cấp từ 1.7.2025).
            return { findById: async (id) => (id === 11393 ? { id: 11393, name: 'Phường Mễ Trì', parent: 1 } : { id, name: 'Hà Nội' }) };
        },
    };
    a.calls = calls;
    return a;
}

describe('res.address.find_or_create · tạo mới', () => {
    it('có toạ độ → ghi cùng lúc lúc tạo, chỉ 1 lần write', async () => {
        const a = makeAddress();
        const rs = await a.find_or_create({ ward_id: 11393, line1: '12 Lê Lợi', lat: 21.028511, lng: 105.804817 });
        assert.equal(a.calls.write.length, 1);
        assert.equal(a.calls.write[0].lat, 21.028511);
        assert.equal(a.calls.write[0].lng, 105.804817);
        assert.equal(rs.lat, 21.028511);
    });

    it('không khai toạ độ → payload không mang lat/lng', async () => {
        const a = makeAddress();
        await a.find_or_create({ ward_id: 11393, line1: '12 Lê Lợi' });
        assert.equal(a.calls.write.length, 1);
        assert.equal(a.calls.write[0].lat, undefined);
        assert.equal(a.calls.write[0].lng, undefined);
    });

    it('dấu phẩy thập phân → lưu xuống dạng số, không phải chuỗi', async () => {
        const a = makeAddress();
        await a.find_or_create({ ward_id: 11393, line1: '12 Lê Lợi', lat: '21,028511', lng: '105,804817' });
        assert.strictEqual(a.calls.write[0].lat, 21.028511);
        assert.strictEqual(a.calls.write[0].lng, 105.804817);
    });
});

describe('res.address.find_or_create · địa chỉ đã có', () => {
    const found = { id: 500, district_id: 77, lat: null, lng: null };

    it('không khai toạ độ → KHÔNG write, giữ nguyên bản ghi (caller cũ không đổi hành vi)', async () => {
        const a = makeAddress({ existing: Object.assign({}, found) });
        const rs = await a.find_or_create({ ward_id: 11393, line1: '12 Lê Lợi' });
        assert.equal(rs.id, 500);
        assert.equal(a.calls.write.length, 0);
    });

    it('có toạ độ mới → cập nhật lên chính bản ghi đó', async () => {
        const a = makeAddress({ existing: Object.assign({}, found) });
        const rs = await a.find_or_create({ ward_id: 11393, line1: '12 Lê Lợi', lat: 21.5, lng: 105.5 });
        assert.equal(rs.id, 500);
        assert.equal(a.calls.write.length, 1);
        assert.equal(a.calls.write[0].id, 500);
        assert.equal(a.calls.write[0].lat, 21.5);
        assert.equal(rs.lat, 21.5, 'bản ghi trả về phải phản ánh toạ độ vừa ghi');
    });

    it('truyền kèm district_id — write() bỏ trống sẽ xoá quận/huyện của địa chỉ cũ 3 cấp', async () => {
        const a = makeAddress({ existing: Object.assign({}, found) });
        await a.find_or_create({ ward_id: 11393, line1: '12 Lê Lợi', lat: 21.5, lng: 105.5 });
        assert.equal(a.calls.write[0].district_id, 77);
    });

    it('toạ độ trùng toạ độ đang có → không write lại', async () => {
        const a = makeAddress({ existing: Object.assign({}, found, { lat: 21.5, lng: 105.5 }) });
        await a.find_or_create({ ward_id: 11393, line1: '12 Lê Lợi', lat: 21.5, lng: 105.5 });
        assert.equal(a.calls.write.length, 0);
    });

    it('bản ghi cũ chưa có toạ độ (null) → điền vào, không nhầm là đã trùng', async () => {
        const a = makeAddress({ existing: Object.assign({}, found) });
        await a.find_or_create({ ward_id: 11393, line1: '12 Lê Lợi', lat: 0, lng: 0 });
        assert.equal(a.calls.write.length, 1);
    });
});

describe('res.address.parse_coords', () => {
    const a = Object.create(Address.prototype);

    it('không khai gì → null', () => {
        assert.equal(a.parse_coords({}), null);
        assert.equal(a.parse_coords({ lat: '', lng: '' }), null);
    });

    it('chỉ khai 1 vế → lỗi', () => {
        assert.throws(() => a.parse_coords({ lat: 21.5 }), /đủ cả vĩ độ và kinh độ/);
        assert.throws(() => a.parse_coords({ lng: 105.5 }), /đủ cả vĩ độ và kinh độ/);
    });

    it('không phải số → lỗi', () => {
        assert.throws(() => a.parse_coords({ lat: 'x', lng: 105.5 }), /Vĩ độ "x" không phải toạ độ hợp lệ/);
    });

    it('đảo nhầm vĩ độ / kinh độ → lỗi thay vì ghi sai vị trí', () => {
        assert.throws(() => a.parse_coords({ lat: 105.804817, lng: 21.028511 }), /ngoài khoảng -90\.\.90/);
    });

    it('kinh độ ngoài -180..180 → lỗi', () => {
        assert.throws(() => a.parse_coords({ lat: 21.5, lng: 999 }), /ngoài khoảng -180\.\.180/);
    });
});
