const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { lead_time, compute_line, summarize } = require('../lib/risk-metrics');

const P = {
    doi_target: 45, doi_red: 90, price_up: 5, sell_thru: 70,
    trend_down: 30, dev_max: 20, exp_max: 10, intransit_days: 30,
};

/** Dòng "khoẻ": bán đều 1200/tháng, tồn 1150, không giữ, không đang về. */
function line(over) {
    return Object.assign({
        product: 1, is_combo: false, items_per_box: 1, life_time: 12,
        qty_prev: 3000, price_prev: 42000, price_now: 43500, sold_since: 2850,
        m3: 1180, m2: 1290, m1: 1280, d30: 1260,
        stock: 1150, intransit: 0, reserved: 0, held: 0, near_expiry: 0,
        order_qty: 1200,
    }, over || {});
}

describe('risk-metrics · lead_time', () => {
    const now = new Date('2026-09-21T00:00:00Z');

    it('trả số ngày còn lại tới ngày giao dự kiến', () => {
        const r = lead_time('2026-10-01T00:00:00Z', now);
        assert.equal(r.days, 10);
        assert.equal(r.missing, false);
        assert.equal(r.overdue, false);
    });

    it('thiếu ngày dự kiến → 0 ngày và bật cờ missing, không ném lỗi', () => {
        for (const v of [null, undefined, '', 'khong-phai-ngay']) {
            const r = lead_time(v, now);
            assert.equal(r.days, 0, 'giá trị: ' + v);
            assert.equal(r.missing, true);
        }
    });

    it('ngày dự kiến đã qua → 0 ngày và bật cờ overdue', () => {
        const r = lead_time('2026-09-01T00:00:00Z', now);
        assert.equal(r.days, 0);
        assert.equal(r.overdue, true);
        assert.equal(r.missing, false);
    });
});

describe('risk-metrics · compute_line', () => {
    it('tính đúng bộ chỉ số cơ bản', () => {
        const m = compute_line(line(), P, 10);
        assert.equal(m.per_day, 42);                         // 1260 / 30
        assert.equal(m.avg3, 1250);                          // (1280+1290+1180)/3
        assert.equal(m.avail, 1150);                         // 1150 + 0 + 0 - 0
        assert.ok(Math.abs(m.doi_now - 1150 / 42) < 1e-9);
        assert.ok(Math.abs(m.sell_thru - 2850 / 3000) < 1e-9);
        assert.ok(Math.abs(m.price_delta - (43500 / 42000 - 1)) < 1e-9);
        // need = 42*(45+10) - 1150 = 1160 ; moq = 1 -> should = 1160
        assert.equal(m.should_qty, 1160);
        assert.ok(Math.abs(m.dev_rate - (1200 / 1160 - 1)) < 1e-9);
        assert.ok(Math.abs(m.doi_after - (1150 + 1200) / 42) < 1e-9);
        assert.equal(m.money, 1200 * 43500);
    });

    it('tồn khả dụng cộng lại phần tạm giữ để không trừ hai lần', () => {
        // 200 đv đã tạm giữ: đã bị trừ khỏi qty_instock nên stock chỉ còn 950,
        // nhưng vẫn nằm trong reserved = 300.
        const m = compute_line(line({ stock: 950, held: 200, reserved: 300, intransit: 100 }), P, 0);
        assert.equal(m.avail, 950 + 200 + 100 - 300);
        // nếu quên cộng held sẽ ra 750 — sai 200 đv
        assert.notEqual(m.avail, 750);
    });

    it('làm tròn SL nên mua lên bội số quy cách (items_per_box)', () => {
        const m = compute_line(line({ items_per_box: 240 }), P, 10);
        assert.equal(m.should_qty, 1200);   // ceil(1160/240)*240
        assert.equal(m.moq, 240);
    });

    it('quy cách ≤ 0 coi như 1, không chia cho 0', () => {
        for (const box of [0, -5, null, undefined]) {
            const m = compute_line(line({ items_per_box: box }), P, 10);
            assert.equal(m.moq, 1);
            assert.equal(m.should_qty, 1160);
        }
    });

    it('3 tháng không bán → không đề xuất mua', () => {
        const m = compute_line(line({ m1: 0, m2: 0, m3: 0, d30: 0 }), P, 10);
        assert.equal(m.avg3, 0);
        assert.equal(m.should_qty, 0);
    });

    it('per_day = 0 → DOI trả null chứ không NaN/Infinity', () => {
        const m = compute_line(line({ d30: 0 }), P, 10);
        assert.equal(m.per_day, 0);
        assert.equal(m.doi_now, null);
        assert.equal(m.doi_after, null);
    });

    it('không có lịch sử mua → % chênh giá và % tiêu thụ trả null', () => {
        const m = compute_line(line({ price_prev: 0, qty_prev: 0 }), P, 10);
        assert.equal(m.price_delta, null);
        assert.equal(m.sell_thru, null);
    });

    it('should_qty = 0 → % lệch trả null, không chia cho 0', () => {
        // tồn đã thừa so mục tiêu nên không cần mua
        const m = compute_line(line({ stock: 999999 }), P, 10);
        assert.equal(m.should_qty, 0);
        assert.equal(m.dev_rate, null);
    });

    it('mọi chỉ số đều hữu hạn hoặc null với dòng rỗng hoàn toàn', () => {
        const m = compute_line({}, P, 0);
        for (const [k, v] of Object.entries(m)) {
            assert.ok(v === null || Number.isFinite(v), `${k} = ${v}`);
        }
    });
});

describe('risk-metrics · summarize', () => {
    it('cộng dồn và đếm cờ toàn đơn', () => {
        const rows = [
            { order_qty: 1200, flag: 'green', metrics: compute_line(line(), P, 10) },
            { order_qty: 0, flag: 'red', metrics: compute_line(line({ order_qty: 0 }), P, 10) },
            { order_qty: 500, flag: 'yellow', metrics: compute_line(line({ order_qty: 500 }), P, 10) },
        ];
        const t = summarize(rows);
        assert.equal(t.sku_count, 3);
        assert.equal(t.red_count, 1);
        assert.equal(t.yellow_count, 1);
        assert.equal(t.order_qty, 1700);
        assert.ok(Number.isFinite(t.doi_after));
    });

    it('đơn rỗng → không NaN', () => {
        const t = summarize([]);
        assert.equal(t.sku_count, 0);
        assert.equal(t.doi_after, null);
        assert.equal(t.dev_rate, null);
    });
});
