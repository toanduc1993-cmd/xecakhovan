const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { compute_line } = require('../lib/risk-metrics');
const { evaluate, fmt, pct } = require('../lib/risk-flags');

const P = {
    doi_target: 45, doi_red: 90, price_up: 5, sell_thru: 70,
    trend_down: 30, dev_max: 20, exp_max: 10, intransit_days: 30,
};

/** Dòng nền "sạch" — không vi phạm quy tắc nào. */
function clean(over) {
    return Object.assign({
        is_combo: false, items_per_box: 1,
        qty_prev: 3000, price_prev: 42000, price_now: 42000, sold_since: 2850,
        m3: 1200, m2: 1200, m1: 1200, d30: 1200,
        stock: 1000, intransit: 0, reserved: 0, held: 0, near_expiry: 0,
        order_qty: 0,
    }, over || {});
}

/** Chấm cờ cho một dòng thô. */
function run(over, lead) {
    const raw = clean(over);
    const m = compute_line(raw, P, lead === undefined ? 0 : lead);
    return Object.assign({ metrics: m }, evaluate(raw, m, P));
}

describe('risk-flags · dòng sạch', () => {
    it('không vi phạm gì → XANH, không lý do', () => {
        // order_qty đặt đúng bằng SL nên mua để không dính quy tắc lệch
        const raw = clean();
        const m0 = compute_line(raw, P, 0);
        const r = run({ order_qty: m0.should_qty });
        assert.equal(r.flag, 'green');
        assert.deepEqual(r.reasons, []);
    });
});

describe('risk-flags · 4 quy tắc ĐỎ', () => {
    it('R1 hàng chết: 3 tháng không bán nhưng còn tồn', () => {
        const r = run({ m1: 0, m2: 0, m3: 0, d30: 0, stock: 500 });
        assert.equal(r.flag, 'red');
        assert.ok(r.reasons.some((x) => x.includes('Hàng chết')));
    });

    it('R1 không bật khi đã hết tồn', () => {
        const r = run({ m1: 0, m2: 0, m3: 0, d30: 0, stock: 0 });
        assert.ok(!r.reasons.some((x) => x.includes('Hàng chết')));
    });

    it('R1 với SP combo → không bật cờ đỏ, chỉ ghi chú', () => {
        const r = run({ m1: 0, m2: 0, m3: 0, d30: 0, stock: 500, is_combo: true });
        assert.ok(!r.reasons.some((x) => x.includes('Hàng chết')));
        assert.ok(r.notes.some((x) => x.includes('combo')));
        assert.notEqual(r.flag, 'red');
    });

    it('R2 DOI sau nhập vượt ngưỡng đỏ — đúng tại biên', () => {
        // per_day = 40 (d30 = 1200); DOI sau nhập = (avail + order)/40
        // avail = 1000, cần DOI = 90 => order = 90*40 - 1000 = 2600
        const at = run({ order_qty: 2600 });
        assert.ok(!at.reasons.some((x) => x.includes('DOI sau nhập')), 'bằng ngưỡng thì chưa bật');
        const over = run({ order_qty: 2601 });
        assert.equal(over.flag, 'red');
        assert.ok(over.reasons.some((x) => x.includes('DOI sau nhập')));
    });

    it('R3 cận date vượt tỉ lệ cho phép — đúng tại biên', () => {
        const at = run({ stock: 1000, near_expiry: 100 });      // đúng 10%
        assert.ok(!at.reasons.some((x) => x.includes('Cận date')));
        const over = run({ stock: 1000, near_expiry: 101 });
        assert.equal(over.flag, 'red');
        assert.ok(over.reasons.some((x) => x.includes('Cận date')));
    });

    it('R4 hàng đang về đã đủ bán mà vẫn đặt thêm — đúng tại biên', () => {
        // per_day = 40, ngưỡng 30 ngày => intransit >= 1200 là bật (dùng >=)
        const below = run({ intransit: 1199, order_qty: 10 });
        assert.ok(!below.reasons.some((x) => x.includes('Đang về')));
        const at = run({ intransit: 1200, order_qty: 10 });
        assert.equal(at.flag, 'red');
        assert.ok(at.reasons.some((x) => x.includes('Đang về')));
    });

    it('R4 không bật khi không đặt thêm gì', () => {
        const r = run({ intransit: 5000, order_qty: 0 });
        assert.ok(!r.reasons.some((x) => x.includes('Đang về')));
    });
});

describe('risk-flags · 4 quy tắc VÀNG', () => {
    it('R5 giá tăng quá ngưỡng — đúng tại biên', () => {
        const at = run({ price_prev: 100, price_now: 105 });      // đúng +5%
        assert.ok(!at.reasons.some((x) => x.includes('Giá tăng')));
        const over = run({ price_prev: 100, price_now: 106 });
        assert.equal(over.flag, 'yellow');
        assert.ok(over.reasons.some((x) => x.includes('Giá tăng')));
    });

    it('R5 giá giảm thì không cảnh báo', () => {
        const r = run({ price_prev: 100, price_now: 80 });
        assert.ok(!r.reasons.some((x) => x.includes('Giá tăng')));
    });

    it('R6 sức bán giảm mạnh so BQ 3 tháng — đúng tại biên', () => {
        // avg3 phải giữ nguyên nên chỉnh m1 kèm m2/m3 cho tổng không đổi
        const at = run({ m3: 1400, m2: 1360, m1: 840, d30: 1200 });   // avg3 = 1200, m1 = 70%
        assert.ok(!at.reasons.some((x) => x.includes('Sức bán giảm')));
        const over = run({ m3: 1400, m2: 1361, m1: 839, d30: 1200 });
        assert.ok(over.reasons.some((x) => x.includes('Sức bán giảm')));
    });

    it('R7 lô trước tiêu thụ chưa đạt — đúng tại biên', () => {
        const at = run({ qty_prev: 1000, sold_since: 700 });      // đúng 70%
        assert.ok(!at.reasons.some((x) => x.includes('tiêu thụ')));
        const under = run({ qty_prev: 1000, sold_since: 699 });
        assert.equal(under.flag, 'yellow');
        assert.ok(under.reasons.some((x) => x.includes('tiêu thụ')));
    });

    it('R8 SL đề xuất lệch quá ngưỡng, cả hai chiều', () => {
        const base = compute_line(clean(), P, 0);
        const should = base.should_qty;
        assert.ok(should > 0, 'fixture phải có SL nên mua > 0');

        const at = run({ order_qty: Math.round(should * 1.2) });     // đúng +20%
        assert.ok(!at.reasons.some((x) => x.includes('Lệch SL')));

        const over = run({ order_qty: Math.ceil(should * 1.25) });
        assert.ok(over.reasons.some((x) => x.includes('Lệch SL')));
        assert.ok(over.reasons.some((x) => x.includes('+')), 'mua thừa hiện dấu +');

        const under = run({ order_qty: Math.floor(should * 0.5) });
        assert.ok(under.reasons.some((x) => x.includes('Lệch SL')));
    });
});

describe('risk-flags · gộp cờ', () => {
    it('ĐỎ đè VÀNG khi dính cả hai loại', () => {
        const r = run({ stock: 1000, near_expiry: 900, price_prev: 100, price_now: 200, order_qty: 50 });
        assert.equal(r.flag, 'red');
        assert.ok(r.reasons.some((x) => x.includes('Cận date')));
        assert.ok(r.reasons.some((x) => x.includes('Giá tăng')));
    });

    it('gộp nhiều lý do trong một dòng', () => {
        const r = run({ m1: 0, m2: 0, m3: 0, d30: 0, stock: 500, near_expiry: 400 });
        assert.equal(r.flag, 'red');
        assert.ok(r.reasons.length >= 2);
    });

    it('dòng rỗng hoàn toàn không ném lỗi', () => {
        const m = compute_line({}, P, 0);
        const r = evaluate({}, m, P);
        assert.equal(r.flag, 'green');
    });
});

describe('risk-flags · định dạng số kiểu Việt Nam', () => {
    it('fmt dùng dấu chấm ngăn nghìn, phẩy thập phân', () => {
        assert.equal(fmt(1234567), '1.234.567');
        assert.equal(fmt(1234.56, 1), '1.234,6');
        assert.equal(fmt(-1500), '-1.500');
        assert.equal(fmt(null), '—');
        assert.equal(fmt(Infinity), '—');
    });

    it('pct nhân 100 và gắn %', () => {
        assert.equal(pct(0.153), '15,3%');
        assert.equal(pct(null), '—');
    });
});
