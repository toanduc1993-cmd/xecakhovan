const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const Model = require('template-core').models.Model;
const WhCustomer = require('../models/wh.customer');

/* Import Excel wh.customer (màn admin/warehouse/import) đi qua base _import → _write, BỎ QUA
 * write() nên trước đây không tự sinh mã — dòng thiếu "code" fail "Trường Mã là bắt buộc".
 * Override _import: có code → giữ nguyên; chưa có code (tạo mới) → tự sinh từ res.sequence
 * 'wh.customer' (đúng logic write(), lặp tới khi không trùng). */

function makeCustomer({ existingCodes = [], seq = ['KH0001', 'KH0002'] } = {}) {
    const m = Object.create(WhCustomer.prototype);
    let i = 0;
    m.db = {
        getModel: (n) => {
            if (n !== 'res.sequence') throw new Error('no ' + n);
            return {
                findById: async (id) => ({ id }),
                generate: async () => seq[i++],
            };
        },
    };
    m.count = async (domains) => (existingCodes.includes(domains[0][2]) ? 1 : 0);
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

describe('wh.customer._import · tự sinh mã khi file không có cột code', () => {
    it('không có code → sinh từ sequence wh.customer rồi mới ghi', async () => {
        const m = makeCustomer();
        const out = await importWith(m, { name: 'Tạp hoá A' });
        assert.equal(out.code, 'KH0001');
        assert.equal(out.name, 'Tạp hoá A');
    });

    it('mã sinh ra trùng mã có sẵn → lặp sequence tới khi không trùng (như write)', async () => {
        const m = makeCustomer({ existingCodes: ['KH0001'] });
        const out = await importWith(m, { name: 'Tạp hoá B' });
        assert.equal(out.code, 'KH0002');
    });

    it('có code trong file → giữ nguyên, KHÔNG sinh', async () => {
        const m = makeCustomer();
        const out = await importWith(m, { code: 'VNP123', name: 'GĐ BĐ xã' });
        assert.equal(out.code, 'VNP123');
    });

    it('dòng update (có id) → không sinh mã', async () => {
        const m = makeCustomer();
        const out = await importWith(m, { id: 7, name: 'Đổi tên' });
        assert.equal(out.code, undefined);
    });

    it('code rỗng/khoảng trắng coi như chưa có → sinh', async () => {
        const m = makeCustomer();
        const out = await importWith(m, { code: '  ', name: 'Tạp hoá C' });
        assert.equal(out.code, 'KH0001');
    });
});
