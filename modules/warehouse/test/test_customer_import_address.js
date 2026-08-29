const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const Model = require('template-core').models.Model;
const WhCustomer = require('../models/wh.customer');

/* Import Excel wh.customer nhận thêm 2 cột địa chỉ: address_line (số nhà/đường) và
 * address_ward (ID phường/xã của res.address.entity — file xuất sẵn ID, không phải tên).
 * _import bóc 2 cột này ra, tìm res.address khớp chính xác (find_or_create), chưa có thì
 * tạo mới, rồi set field address. Cột địa chỉ KHÔNG được lọt xuống _write vì không phải
 * field của wh_customer. */

function makeCustomer({ existingCodes = [], seq = ['KH0001', 'KH0002'], wards = [11393] } = {}) {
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
                        return { id: found ? 500 : 900 };
                    },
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

describe('wh.customer.importable_fields · gợi ý cột địa chỉ trên màn import', () => {
    it('liệt kê thêm address_line và address_ward sau các field của model', async () => {
        const m = Object.create(WhCustomer.prototype);
        const origin = Model.prototype.importable_fields;
        Model.prototype.importable_fields = function () {
            return [{ field: 'code', label: 'Mã', required: true }];
        };
        try {
            const fields = m.importable_fields().map((f) => f.field);
            assert.deepEqual(fields, ['code', 'address_line', 'address_ward']);
        } finally {
            Model.prototype.importable_fields = origin;
        }
    });
});
