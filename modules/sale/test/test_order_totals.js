const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const SaleOrder = require('../models/sale.order');
const BtSaleman = require('../../btnet/models/bt.saleman');
const { normalizeLineMoney, assertFiniteTotals, assertNonZeroTotal } = require('../lib/order_totals');

// _calc_cost không dùng this → gọi thẳng qua prototype, không cần DB.
const calc = (lines) => SaleOrder.prototype._calc_cost(lines);
const calcBt = (lines) => BtSaleman.prototype._calc_cost(lines);

describe('Giá trị đơn · _calc_cost chống NaN (root cause 0đ thanh tổng)', () => {
    it('2 dòng đủ field → tổng đúng (price - discount) * qty * (1 + vat/100)', () => {
        const lines = [
            { price: 100000, discount: 5000, quantity: 15, vat: 0 },   // 1.425.000
            { price: 10000, discount: 0, quantity: 10, vat: 10 },      //   110.000
        ];
        assert.equal(calc(lines), 1535000);
    });
    it('dòng THIẾU vat (null/undefined) → coi như 0 (khớp default cột DB), KHÔNG ra NaN', () => {
        assert.equal(calc([{ price: 100000, discount: 0, quantity: 2 }]), 200000);
        assert.equal(calc([{ price: 100000, discount: 0, quantity: 2, vat: null }]), 200000);
    });
    it('dòng THIẾU discount (null/undefined, không có discount_rate) → coi như 0, KHÔNG ra NaN', () => {
        assert.equal(calc([{ price: 50000, quantity: 3, vat: 0 }]), 150000);
        assert.equal(calc([{ price: 50000, discount: null, quantity: 3, vat: 0 }]), 150000);
    });
    it('discount_rate > 0 vẫn tính discount theo rate như cũ', () => {
        // 10% của 100000 = 10000 → (100000-10000)*1 = 90000
        assert.equal(calc([{ price: 100000, discount_rate: 10, quantity: 1, vat: 0 }]), 90000);
    });
    it('bản sao bt.saleman._calc_cost (preview App) cứng hoá y hệt', () => {
        assert.equal(calcBt([{ price: 100000, quantity: 2 }]), 200000);
        assert.equal(calcBt([{ price: 100000, discount: 5000, quantity: 15, vat: 0 }]), 1425000);
    });
    it('dữ liệu rác (price không phải số) → NaN → assertFiniteTotals CHẶN, không lưu lặng lẽ', () => {
        const lines = [{ price: 'abc', discount: 0, quantity: 1, vat: 0, product_code: 'SP01' }];
        const total = calc(lines);
        assert.ok(Number.isNaN(total));
        assert.throws(() => assertFiniteTotals({ total_cost: total, total_receivable: 0 }, lines), /Không tính được giá trị đơn hàng.*SP01/);
    });
});

describe('Giá trị đơn · normalizeLineMoney', () => {
    it('null/undefined/rỗng → 0; giá trị hợp lệ giữ nguyên', () => {
        const l = normalizeLineMoney({ price: 100, quantity: 1 });
        assert.equal(l.vat, 0);
        assert.equal(l.discount, 0);
        const l2 = normalizeLineMoney({ price: 100, quantity: 1, vat: '', discount: null, discount_rate: undefined });
        assert.equal(l2.vat, 0);
        assert.equal(l2.discount, 0);
        assert.equal(l2.discount_rate, 0);
        const l3 = normalizeLineMoney({ price: 100, quantity: 1, vat: 10, discount: 5, discount_rate: 2 });
        assert.deepEqual([l3.vat, l3.discount, l3.discount_rate], [10, 5, 2]);
    });
});

describe('Giá trị đơn · assertFiniteTotals / assertNonZeroTotal', () => {
    it('tổng hữu hạn → pass', () => {
        assert.doesNotThrow(() => assertFiniteTotals({ total_cost: 1535000, total_receivable: 1535000 }, []));
    });
    it('total_cost = NaN → ném lỗi rõ (chặn dữ liệu rác vào DB — SUM dính 1 đơn NaN là mọi tổng/BC ra 0đ)', () => {
        assert.throws(() => assertFiniteTotals({ total_cost: NaN, total_receivable: 100 }, []), /Không tính được giá trị đơn hàng/);
    });
    it('total_receivable = NaN → ném lỗi rõ', () => {
        assert.throws(() => assertFiniteTotals({ total_cost: 100, total_receivable: NaN }, []), /Không tính được số phải thu/);
    });
    it('guard 0đ (kênh App): đơn CÓ dòng hàng mà tổng = 0 → chặn', () => {
        assert.throws(() => assertNonZeroTotal({ total_cost: 0 }, [{ price: 0, quantity: 1 }]), /giá trị tính ra 0/);
    });
    it('guard 0đ: tổng > 0 → pass', () => {
        assert.doesNotThrow(() => assertNonZeroTotal({ total_cost: 1000 }, [{ price: 1000, quantity: 1 }]));
    });
});

/* ===================== Script backfill total_cost NaN ===================== */
const { backfill, recomputeCost } = require('../../btnet/scripts/backfill-order-total-cost');

describe('Backfill total_cost NaN · dry-run/apply/idempotent', () => {
    function makeDb(fx) {
        const updates = [];
        const pool = {
            query: async (sql, params) => {
                if (/UPDATE sale_order/.test(sql)) { updates.push({ sql, params }); return { rowCount: 1 }; }
                if (/FROM sale_order_line/.test(sql)) return { rows: fx.linesByOrder[params[0]] || [] };
                if (/FROM sale_order/.test(sql)) return { rows: fx.badOrders };
                throw new Error('SQL không mong đợi: ' + sql);
            },
        };
        return { db: { pool, log: async () => {} }, updates };
    }
    const fx = {
        badOrders: [
            { id: 1990, code: 'DH.2507.0009', status: 1, old_cost: 'NaN', receivable: 'NaN' },
            { id: 540, code: 'DH.2306.0003', status: 90, old_cost: 'NaN', receivable: 'NaN' },
        ],
        linesByOrder: {
            1990: [{ product: 51842, product_code: 'SP1', quantity: 15, price: 100000, discount: 5000, discount_rate: 0, vat: 0 }],
            540: [{ product: 1, product_code: 'SP2', quantity: 1, price: 'rác', discount: null, discount_rate: 0, vat: 0 }],
        },
    };

    it('recomputeCost dùng đúng công thức core (null → 0)', () => {
        assert.equal(recomputeCost([{ quantity: 15, price: 100000, discount: 5000, discount_rate: 0, vat: null }]), 1425000);
    });
    it('dry-run: KHÔNG UPDATE; báo đủ old/new + receivable KHÔNG đụng; dòng rác → skipped', async () => {
        const { db, updates } = makeDb(fx);
        const r = await backfill(db, { apply: false });
        assert.equal(updates.length, 0, 'dry-run không được ghi');
        assert.equal(r.found, 2);
        assert.equal(r.rows.length, 1);
        assert.equal(r.rows[0].new_total_cost, 1425000);
        assert.match(r.rows[0].total_receivable, /KHÔNG đụng/);
        assert.equal(r.skipped.length, 1);
        assert.equal(r.receivable_nan_untouched, 1);
    });
    it('apply: UPDATE CHỈ total_cost, WHERE giữ điều kiện NaN (idempotent), KHÔNG câu nào đụng total_receivable', async () => {
        const { db, updates } = makeDb(fx);
        const r = await backfill(db, { apply: true });
        assert.equal(r.fixed, 1);
        assert.equal(updates.length, 1);
        assert.match(updates[0].sql, /SET total_cost = \$2/);
        assert.match(updates[0].sql, /total_cost = 'NaN'::float8/);
        assert.ok(!/total_receivable/.test(updates[0].sql), 'không được đụng total_receivable');
        assert.deepEqual(updates[0].params, [1990, 1425000]);
    });
});
