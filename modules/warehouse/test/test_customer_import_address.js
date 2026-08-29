const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const Model = require('template-core').models.Model;
const WhCustomer = require('../models/wh.customer');
const RealAddress = require('../../../core/db/models/res.address');

/* Import Excel wh.customer nhận thêm các cột địa chỉ: address_line (số nhà/đường),
 * address_ward (ID phường/xã của res.address.entity — file xuất sẵn ID, không phải tên),
 * address_lat + address_lng (toạ độ). _import bóc các cột này ra, tìm res.address khớp
 * chính xác (find_or_create), chưa có thì tạo mới, set field address, rồi ghi toạ độ lên
 * chính bản ghi địa chỉ đó. Cột địa chỉ KHÔNG được lọt xuống _write vì không phải field
 * của wh_customer. */

function makeCustomer({ existingCodes = [], seq = ['KH0001', 'KH0002'], wards = [11393], existing_address = null } = {}) {
    const m = Object.create(WhCustomer.prototype);
    let i = 0;
    const calls = { generated: 0, find_or_create: [] };
    m.db = {
        getModel: (n) => {
            if (n === 'res.sequence') {
                return {
                    findById: async (id) => ({ id }),
                    generate: async () => { calls.generated++; return seq[i++]; },
                };
            }
            if (n === 'res.address.entity') {
                return {
                    first: async (domains) => (wards.includes(domains[0][2]) ? { id: domains[0][2] } : undefined),
                };
            }
            if (n === 'res.address') {
                return {
                    // Địa chỉ đã có: ward 11393 + "12 Lê Lợi" → id 500. Còn lại coi như tạo mới → id 900.
                    find_or_create: async (addr) => {
                        calls.find_or_create.push(addr);
                        const found = addr.ward_id === 11393 && addr.line1 === '12 Lê Lợi';
                        if (found) {
                            return Object.assign({ id: 500, district_id: 1, lat: null, lng: null }, existing_address || {});
                        }
                        return { id: 900, district_id: 1 };
                    },
                    // Việc ghi/không ghi toạ độ là của res.address.find_or_create — test riêng ở
                    // modules/system/test/test_address_find_or_create.js. Ở đây chỉ kiểm phần
                    // import: bóc cột, parse, và chuyển đúng xuống find_or_create.
                    parse_coords: RealAddress.prototype.parse_coords,
                };
            }
            throw new Error('no ' + n);
        },
    };
    m.count = async (domains) => (existingCodes.includes(domains[0][2]) ? 1 : 0);
    m.calls = calls;
    return m;
}

/** Chạy _import với base Model._import bị thay bằng spy (không đụng DB). */
async function importWith(m, args) {
    const origin = Model.prototype._import;
    let captured = null;
    Model.prototype._import = async function (a, o) { captured = a; return a; };
    try {
        await m._import(args);
    } finally {
        Model.prototype._import = origin;
    }
    return captured;
}

describe('wh.customer._import · cột địa chỉ address_line + address_ward', () => {
    it('địa chỉ đã tồn tại → dùng lại id đó, KHÔNG tạo mới', async () => {
        const m = makeCustomer();
        const out = await importWith(m, { name: 'Tạp hoá A', address_line: '12 Lê Lợi', address_ward: 11393 });
        assert.equal(out.address, 500);
        assert.deepEqual(m.calls.find_or_create, [{ ward_id: 11393, line1: '12 Lê Lợi' }]);
    });

    it('chưa có địa chỉ khớp → tạo mới rồi set address', async () => {
        const m = makeCustomer();
        const out = await importWith(m, { name: 'Tạp hoá B', address_line: '99 Ngõ Mới', address_ward: 11393 });
        assert.equal(out.address, 900);
    });

    it('bóc cột địa chỉ khỏi args — không được lọt xuống _write', async () => {
        const m = makeCustomer();
        const out = await importWith(m, { name: 'Tạp hoá C', address_line: '12 Lê Lợi', address_ward: 11393 });
        assert.ok(!('address_line' in out));
        assert.ok(!('address_ward' in out));
    });

    it('ID phường/xã dạng chuỗi (ô Excel text) vẫn nhận', async () => {
        const m = makeCustomer();
        const out = await importWith(m, { name: 'Tạp hoá D', address_line: '12 Lê Lợi', address_ward: ' 11393 ' });
        assert.equal(out.address, 500);
    });

    it('chỉ có address_ward, không có số nhà → vẫn gắn địa chỉ cấp phường/xã', async () => {
        const m = makeCustomer();
        const out = await importWith(m, { name: 'Tạp hoá E', address_ward: 11393 });
        assert.equal(out.address, 900);
        assert.deepEqual(m.calls.find_or_create, [{ ward_id: 11393, line1: '' }]);
    });

    it('file không có cột địa chỉ → không đụng tới address', async () => {
        const m = makeCustomer();
        const out = await importWith(m, { name: 'Tạp hoá F' });
        assert.equal(out.address, undefined);
        assert.equal(m.calls.find_or_create.length, 0);
    });

    it('dòng để trống cả 2 cột → giữ nguyên địa chỉ cũ, không lỗi', async () => {
        const m = makeCustomer();
        const out = await importWith(m, { id: 7, name: 'Đổi tên', address_line: '', address_ward: '' });
        assert.equal(out.address, undefined);
        assert.equal(m.calls.find_or_create.length, 0);
    });

    it('dòng update (có id) vẫn gắn được địa chỉ mới', async () => {
        const m = makeCustomer();
        const out = await importWith(m, { id: 7, address_line: '12 Lê Lợi', address_ward: 11393 });
        assert.equal(out.address, 500);
    });

    it('có số nhà nhưng thiếu address_ward → báo lỗi', async () => {
        const m = makeCustomer();
        await assert.rejects(
            () => importWith(m, { name: 'Tạp hoá G', address_line: '12 Lê Lợi' }),
            /thiếu cột address_ward/
        );
    });

    it('address_ward không phải số → báo lỗi', async () => {
        const m = makeCustomer();
        await assert.rejects(
            () => importWith(m, { name: 'Tạp hoá H', address_line: '12 Lê Lợi', address_ward: 'Mễ Trì' }),
            /không phải ID phường\/xã hợp lệ/
        );
    });

    it('address_ward là ID không có trong danh mục → báo lỗi, không tạo địa chỉ', async () => {
        const m = makeCustomer();
        await assert.rejects(
            () => importWith(m, { name: 'Tạp hoá I', address_line: '12 Lê Lợi', address_ward: 999999 }),
            /Không có phường\/xã nào mang ID 999999/
        );
        assert.equal(m.calls.find_or_create.length, 0);
    });

    it('lỗi địa chỉ thì KHÔNG tiêu số sequence — dãy mã KH không bị thủng', async () => {
        const m = makeCustomer();
        await assert.rejects(() => importWith(m, { name: 'Tạp hoá K', address_ward: 999999 }));
        assert.equal(m.calls.generated, 0);
    });

    it('vẫn tự sinh mã như cũ khi dòng có địa chỉ mà thiếu code', async () => {
        const m = makeCustomer();
        const out = await importWith(m, { name: 'Tạp hoá L', address_line: '12 Lê Lợi', address_ward: 11393 });
        assert.equal(out.code, 'KH0001');
        assert.equal(out.address, 500);
    });
});

describe('wh.customer._import · toạ độ address_lat + address_lng', () => {
    it('chuyển toạ độ đã parse xuống find_or_create', async () => {
        const m = makeCustomer();
        const out = await importWith(m, {
            name: 'Tạp hoá M', address_line: '12 Lê Lợi', address_ward: 11393,
            address_lat: 21.028511, address_lng: 105.804817,
        });
        assert.equal(out.address, 500);
        assert.deepEqual(m.calls.find_or_create, [
            { ward_id: 11393, line1: '12 Lê Lợi', lat: 21.028511, lng: 105.804817 },
        ]);
    });

    it('dấu phẩy thập phân (Excel locale vi-VN) → chuyển xuống dạng số, không phải chuỗi', async () => {
        const m = makeCustomer();
        await importWith(m, {
            name: 'Tạp hoá Q', address_line: '12 Lê Lợi', address_ward: 11393,
            address_lat: '21,028511', address_lng: '105,804817',
        });
        assert.deepEqual(m.calls.find_or_create, [
            { ward_id: 11393, line1: '12 Lê Lợi', lat: 21.028511, lng: 105.804817 },
        ]);
    });

    it('không khai toạ độ → không truyền lat/lng, find_or_create giữ nguyên toạ độ cũ', async () => {
        const m = makeCustomer();
        await importWith(m, { name: 'Tạp hoá R', address_line: '12 Lê Lợi', address_ward: 11393 });
        assert.deepEqual(m.calls.find_or_create, [{ ward_id: 11393, line1: '12 Lê Lợi' }]);
    });

    it('cột toạ độ bị bóc khỏi args — không lọt xuống _write', async () => {
        const m = makeCustomer();
        const out = await importWith(m, {
            name: 'Tạp hoá S', address_line: '12 Lê Lợi', address_ward: 11393,
            address_lat: 21.5, address_lng: 105.5,
        });
        assert.ok(!('address_lat' in out));
        assert.ok(!('address_lng' in out));
    });

    it('chỉ có 1 trong 2 cột toạ độ → báo lỗi', async () => {
        const m = makeCustomer();
        await assert.rejects(
            () => importWith(m, { name: 'T1', address_line: '12 Lê Lợi', address_ward: 11393, address_lat: 21.5 }),
            /đủ cả vĩ độ và kinh độ/
        );
    });

    it('toạ độ không phải số → báo lỗi', async () => {
        const m = makeCustomer();
        await assert.rejects(
            () => importWith(m, { name: 'T2', address_line: '12 Lê Lợi', address_ward: 11393, address_lat: 'x', address_lng: 105.5 }),
            /Vĩ độ "x" không phải toạ độ hợp lệ/
        );
    });

    it('đảo nhầm vĩ độ / kinh độ → báo lỗi thay vì ghi sai vị trí', async () => {
        const m = makeCustomer();
        await assert.rejects(
            () => importWith(m, { name: 'T3', address_line: '12 Lê Lợi', address_ward: 11393, address_lat: 105.804817, address_lng: 21.028511 }),
            /ngoài khoảng -90\.\.90/
        );
    });

    it('có toạ độ nhưng không có số nhà → CHẶN: địa chỉ cấp xã dùng chung cả xã', async () => {
        const m = makeCustomer();
        await assert.rejects(
            () => importWith(m, { name: 'T6', address_ward: 11393, address_lat: 21.5, address_lng: 105.5 }),
            /thiếu address_line/
        );
        assert.equal(m.calls.find_or_create.length, 0);
    });

    it('không khai toạ độ thì vẫn gắn được địa chỉ cấp xã như thường', async () => {
        const m = makeCustomer();
        const out = await importWith(m, { name: 'T7', address_ward: 11393 });
        assert.equal(out.address, 900);
    });

    it('có toạ độ nhưng không có cột địa chỉ → báo lỗi, không âm thầm bỏ', async () => {
        const m = makeCustomer();
        await assert.rejects(
            () => importWith(m, { name: 'T4', address_lat: 21.5, address_lng: 105.5 }),
            /thiếu cột address_ward/
        );
    });

    it('toạ độ sai thì KHÔNG tạo địa chỉ và KHÔNG tiêu số sequence', async () => {
        const m = makeCustomer();
        await assert.rejects(() => importWith(m, {
            name: 'T5', address_line: '12 Lê Lợi', address_ward: 11393, address_lat: 'x', address_lng: 'y',
        }));
        assert.equal(m.calls.generated, 0);
        assert.equal(m.calls.find_or_create.length, 0);
    });
});

describe('wh.customer.importable_fields · gợi ý cột địa chỉ trên màn import', () => {
    it('liệt kê thêm các cột address_* sau các field của model', async () => {
        const m = Object.create(WhCustomer.prototype);
        const origin = Model.prototype.importable_fields;
        Model.prototype.importable_fields = function () {
            return [{ field: 'code', label: 'Mã', required: true }];
        };
        try {
            const fields = m.importable_fields().map((f) => f.field);
            assert.deepEqual(fields, ['code', 'address_line', 'address_ward', 'address_lat', 'address_lng']);
        } finally {
            Model.prototype.importable_fields = origin;
        }
    });
});
