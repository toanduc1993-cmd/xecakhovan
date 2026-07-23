const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const Model = require('template-core').models.Model;
const WhCustomer = require('../models/wh.customer');

/* Trạng thái hoạt động của KH (wh_customer.active).
 *
 * KH ngưng giao dịch không xoá được (còn đơn/công nợ lịch sử) → tắt cờ `active`. Hệ quả phải
 * kiểm: KH ngưng biến mất khỏi MỌI ô chọn KH (dropdown), nhưng KHÔNG được biến mất ở màn quản
 * trị và KHÔNG được làm trống ô KH của chứng từ cũ đã trỏ tới KH nay đã ngưng. */

/** Gọi WhCustomer.prototype.search với base Model.search bị thay bằng spy. */
async function searchWith(domains, options) {
    const origin = Model.prototype.search;
    let captured = null;
    Model.prototype.search = async function (d, o) { captured = { domains: d, options: o }; return []; };
    try {
        await WhCustomer.prototype.search.call({}, domains, options);
    } finally {
        Model.prototype.search = origin;
    }
    return captured.domains;
}

const hasActiveTrue = (domains) => domains.some(
    (d) => Array.isArray(d) && d[0] === 'active' && d[1] === '=' && d[2] === true);

describe('wh.customer.search · lọc KH ngưng khỏi dropdown', () => {
    it('should thêm active = true khi gọi từ dropdown (model-search gửi dropdown: true)', async () => {
        const domains = await searchWith([], { dropdown: true });
        assert.ok(hasActiveTrue(domains));
    });

    it('should giữ nguyên các điều kiện có sẵn khi thêm active', async () => {
        const domains = await searchWith([['code', 'ilike', 'KH']], { dropdown: true });
        assert.deepEqual(domains[0], ['code', 'ilike', 'KH']);
        assert.ok(hasActiveTrue(domains));
    });

    it('should NOT lọc active khi KHÔNG phải dropdown — màn quản trị phải thấy cả KH ngưng', async () => {
        assert.equal(hasActiveTrue(await searchWith([], {})), false);
        assert.equal(hasActiveTrue(await searchWith([], undefined)), false);
    });

    it('🔺 should NOT lọc active khi domain tra theo id — model-search nạp lại KH đang chọn của chứng từ cũ', async () => {
        // Bỏ ngoại lệ này = ô "Khách hàng" của đơn/phiếu cũ hiện TRỐNG khi KH đã ngưng.
        const domains = await searchWith([['id', '=', 7]], { dropdown: true });
        assert.equal(hasActiveTrue(domains), false);
        assert.deepEqual(domains, [['id', '=', 7]]);
    });

    it('should NOT đè khi caller tự khai điều kiện active (báo cáo cần xem cả KH ngưng)', async () => {
        const domains = await searchWith([['active', '=', false]], { dropdown: true });
        assert.equal(hasActiveTrue(domains), false);
        assert.equal(domains.length, 1);
    });

    it('should nhận diện cả tên cột có tiền tố bảng (wh_customer.id / wh_customer.active)', async () => {
        assert.equal(hasActiveTrue(await searchWith([['wh_customer.id', '=', 7]], { dropdown: true })), false);
        assert.equal(hasActiveTrue(await searchWith([['wh_customer.active', '=', false]], { dropdown: true })), false);
    });

    it('should chịu được domain tiền tố có toán tử chuỗi (| , !) — không vỡ khi nối', async () => {
        const input = ['|', ['code', 'ilike', 'A'], ['name', 'ilike', 'A']];
        const domains = await searchWith(input, { dropdown: true });
        assert.deepEqual(domains.slice(0, 3), input);
        assert.deepEqual(domains[3], ['active', '=', true]);
    });

    it('should không mutate mảng domain của caller', async () => {
        const input = [['code', 'ilike', 'A']];
        await searchWith(input, { dropdown: true });
        assert.equal(input.length, 1);
    });
});
