const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const RtMobile = require('../models/rt.mobile');

/* 62A — daily_kpi: 2 chỉ số hiệu quả viếng thăm (A) + lũy kế theo kỳ (B).
 * Mock sale.order/rt.visit TÍNH THẬT từ rows để kiểm chứng logic lọc/distinct,
 * không trả số cứng. */
const logger = { info() {}, debug() {}, warn() {}, error() {} };

function makeMobile(fx) {
    const models = {
        'res.setting': { search: async () => [] },
        'rt.route.assignment': { search: async () => fx.assignments || [] },
        'rt.route.line': { search: async () => fx.lines || [] },
        'rt.route': { search: async () => fx.unlimitedRoutes || [] },
        'wh.customer': { search: async () => fx.customers || [] },
        'rt.visit': {
            search: async (d) => {
                const hasStatus2 = d.some((x) => Array.isArray(x) && x[0] === 'status' && x[2] === 2);
                if (!hasStatus2) return fx.visits || [];
                // lọc theo khung thời gian checkin_at của query (kiểm chứng khung kỳ)
                const ge = d.find((x) => x[0] === 'checkin_at' && x[1] === '>=');
                const le = d.find((x) => x[0] === 'checkin_at' && x[1] === '<=');
                return (fx.doneVisits || []).filter((v) => {
                    const t = new Date(v.checkin_at);
                    return (!ge || t >= ge[2]) && (!le || t <= le[2]);
                });
            },
        },
        'rt.track': { search: async () => fx.track || [] },
        'bt.target': { search: async () => fx.targets || [] },
        'sale.order': {
            STATUS: { CONFIRMED: 20, CANCELED: 90 },
            search: async (domains, opts) => {
                let rows = fx.orderRows || [];
                const ge = domains.find((x) => x[0] === 'created_at' && x[1] === '>=');
                const le = domains.find((x) => x[0] === 'created_at' && x[1] === '<=');
                rows = rows.filter((r) => {
                    const t = new Date(r.created_at);
                    return (!ge || t >= ge[2]) && (!le || t <= le[2]);
                });
                const inCl = domains.find((x) => x[0] === 'customer' && String(x[1]).toUpperCase() === 'IN');
                if (inCl) rows = rows.filter((r) => inCl[2].includes(r.customer));
                const isHitAgg = (opts.fields || []).some((f) => f.as === 'customers_ordered');
                if (isHitAgg) {
                    return [{
                        customers_ordered: String(new Set(rows.map((r) => r.customer)).size),
                        orders_from_visited: String(rows.length),
                    }];
                }
                return [{ revenue: rows.reduce((s, r) => s + (r.total_cost || 0), 0), orders: String(rows.length) }];
            },
        },
    };
    const db = {
        pool: {}, app: { logger, getContext: () => ({}) },
        getModel: (n) => {
            if (!models[n]) throw new Error('no ' + n);
            const mm = models[n];
            if (!mm.columns) mm.columns = [];
            if (!mm.tableName) mm.tableName = n.replace(/\./g, '_');
            return mm;
        },
    };
    const m = new RtMobile(db);
    m.context = { user: { id: 7, username: 'sale7' } };
    return m;
}

const D = '2026-06-01'; // thứ 2
const at = (date, h) => `${date}T${String(h).padStart(2, '0')}:00:00+07:00`;

describe('62A-A · daily_kpi — tỷ lệ đậu đơn + số đơn TB / KH thăm (ngày)', () => {
    it('🔺 A thăm+2 đơn, B thăm+0 đơn, C KHÔNG thăm+1 đơn → visited=2, ordered=1, from_visited=2, hit=50%, per_visit=1.0', async () => {
        const m = makeMobile({
            doneVisits: [
                { customer: 115, status: 2, checkin_at: at(D, 9) },  // A
                { customer: 116, status: 2, checkin_at: at(D, 10) }, // B
            ],
            orderRows: [
                { id: 1, customer: 115, total_cost: 100, created_at: at(D, 9) },
                { id: 2, customer: 115, total_cost: 200, created_at: at(D, 11) },
                { id: 3, customer: 117, total_cost: 999, created_at: at(D, 12) }, // C chưa thăm
            ],
        });
        const r = await m.daily_kpi({ date: D });
        assert.equal(r.visited_customers, 2);
        assert.equal(r.customers_ordered, 1);      // chỉ A — C KHÔNG được tính
        assert.equal(r.orders_from_visited, 2);    // 2 đơn của A
        assert.equal(r.order_hit_rate_pct, 50);
        assert.equal(r.orders_per_visit, 1);
        assert.equal(r.orders, 3);                 // field cũ: MỌI đơn của sale (giữ nguyên nghĩa)
        assert.equal(r.revenue, 1299);
    });
    it('1 KH thăm 2 phiên trong ngày → visits=2 (số phiên, giữ nguyên) nhưng visited_customers=1', async () => {
        const m = makeMobile({
            doneVisits: [
                { customer: 115, status: 2, checkin_at: at(D, 9) },
                { customer: 115, status: 2, checkin_at: at(D, 15) },
            ],
            orderRows: [{ id: 1, customer: 115, total_cost: 100, created_at: at(D, 10) }],
        });
        const r = await m.daily_kpi({ date: D });
        assert.equal(r.visits, 2);
        assert.equal(r.visited_customers, 1);
        assert.equal(r.order_hit_rate_pct, 100);   // 1/1, không phồng vì phiên
        assert.equal(r.orders_per_visit, 1);
    });
    it('không thăm ai → mọi chỉ số hiệu quả = 0, KHÔNG chia-cho-0', async () => {
        const m = makeMobile({ doneVisits: [], orderRows: [{ id: 1, customer: 117, total_cost: 50, created_at: at(D, 9) }] });
        const r = await m.daily_kpi({ date: D });
        assert.equal(r.visited_customers, 0);
        assert.equal(r.customers_ordered, 0);
        assert.equal(r.orders_from_visited, 0);
        assert.equal(r.order_hit_rate_pct, 0);
        assert.equal(r.orders_per_visit, 0);
    });
    it('hit rate luôn ≤ 100', async () => {
        const m = makeMobile({
            doneVisits: [{ customer: 115, status: 2, checkin_at: at(D, 9) }],
            orderRows: [
                { id: 1, customer: 115, total_cost: 1, created_at: at(D, 9) },
                { id: 2, customer: 115, total_cost: 1, created_at: at(D, 10) },
                { id: 3, customer: 115, total_cost: 1, created_at: at(D, 11) },
            ],
        });
        const r = await m.daily_kpi({ date: D });
        assert.ok(r.order_hit_rate_pct <= 100);
        assert.equal(r.orders_per_visit, 3);       // > 1 là hợp lệ
    });
});

/* ===== 62A-B — Lũy kế theo kỳ ===== */
// Tuần chứa 2026-06-01 (T2)..2026-06-07 (CN). Lines weekdays theo isoWeekday (1=T2..7=CN)
// — cùng quy ước today_route/scheduledLines.
describe('62A-B · daily_kpi — lũy kế theo kỳ', () => {
    it('🔺 REGRESSION: gọi {date} không from/to → mode=day, from=to=date, các field cũ y hệt', async () => {
        const m = makeMobile({
            assignments: [{ route: 12 }],
            lines: [
                { id: 101, route: 12, customer: 115, weekdays: [1], sequence: 1, active: true },
                { id: 102, route: 12, customer: 116, weekdays: [1], sequence: 2, active: true },
            ],
            customers: [{ id: 115 }, { id: 116 }],
            doneVisits: [{ customer: 115, status: 2, checkin_at: at(D, 9) }],
            orderRows: [
                { id: 1, customer: 115, total_cost: 100, created_at: at(D, 9) },
                { id: 2, customer: 115, total_cost: 200, created_at: at(D, 10) },
                { id: 3, customer: 117, total_cost: 50, created_at: at(D, 11) },
            ],
            targets: [{ amount: 5000000, from_date: '2026-06-01', to_date: '2026-06-30' }],
        });
        const r = await m.daily_kpi({ date: D });
        // field cũ — công thức cũ nguyên vẹn (coverage = SỐ PHIÊN / điểm lịch NGÀY từ today_route)
        assert.equal(r.revenue, 350);
        assert.equal(r.orders, 3);
        assert.equal(r.visits, 1);
        assert.equal(r.coverage_pct, 50);          // 1 phiên / 2 điểm lịch thứ 2
        assert.equal(r.target.revenue, 5000000);   // _kpi_target cũ: target giao NGÀY, không chia
        assert.equal(r.target.visits, 2);
        // khung kỳ trả kèm
        assert.equal(r.mode, 'day');
        assert.equal(r.from, D);
        assert.equal(r.to, D);
    });

    it('🔺 DISTINCT kỳ: A thăm 3 ngày + có đơn → visited_customers=1 (không phải 3), hit không phồng', async () => {
        const m = makeMobile({
            doneVisits: [
                { customer: 115, status: 2, checkin_at: at('2026-06-01', 9) },
                { customer: 115, status: 2, checkin_at: at('2026-06-02', 9) },
                { customer: 115, status: 2, checkin_at: at('2026-06-03', 9) },
            ],
            orderRows: [{ id: 1, customer: 115, total_cost: 100, created_at: at('2026-06-02', 10) }],
        });
        const r = await m.daily_kpi({ mode: 'range', from: '2026-06-01', to: '2026-06-07' });
        assert.equal(r.visits, 3);                 // số phiên cả kỳ
        assert.equal(r.visited_customers, 1);      // distinct TOÀN kỳ, không cộng từng ngày
        assert.equal(r.customers_ordered, 1);
        assert.equal(r.order_hit_rate_pct, 100);   // 1/1 — không phồng thành 33% hay 300%
        assert.equal(r.mode, 'range');
    });

    it('🔺 Độ phủ (b): union lịch kỳ {A,B,C,D}, ghé {A,B} → 50%; KH E ghé ngoài lịch không tăng mẫu số', async () => {
        const m = makeMobile({
            assignments: [{ route: 12 }],
            lines: [
                { id: 1, route: 12, customer: 115, weekdays: [1], sequence: 1, active: true }, // A - T2
                { id: 2, route: 12, customer: 116, weekdays: [2], sequence: 2, active: true }, // B - T3
                { id: 3, route: 12, customer: 117, weekdays: [3], sequence: 3, active: true }, // C - T4
                { id: 4, route: 12, customer: 118, weekdays: [4], sequence: 4, active: true }, // D - T5
            ],
            doneVisits: [
                { customer: 115, status: 2, checkin_at: at('2026-06-01', 9) },  // A
                { customer: 116, status: 2, checkin_at: at('2026-06-02', 9) },  // B
                { customer: 999, status: 2, checkin_at: at('2026-06-03', 9) },  // E ngoài lịch
            ],
            orderRows: [],
        });
        const r = await m.daily_kpi({ mode: 'range', from: '2026-06-01', to: '2026-06-07' });
        assert.equal(r.visited_customers, 3);      // A, B, E — tử số đếm KH đã ghé (kể cả ngoài lịch)
        assert.equal(r.target.visits, 4);          // union {A,B,C,D} — E KHÔNG vào mẫu số
        assert.equal(r.coverage_pct, 75);          // 3/4
    });

    it('KH lịch F2 xuất hiện 2 thứ trong tuần → union vẫn đếm 1 (distinct)', async () => {
        const m = makeMobile({
            assignments: [{ route: 12 }],
            lines: [{ id: 1, route: 12, customer: 115, weekdays: [1, 4], sequence: 1, active: true }],
            doneVisits: [],
            orderRows: [],
        });
        const r = await m.daily_kpi({ mode: 'range', from: '2026-06-01', to: '2026-06-30' });
        assert.equal(r.target.visits, 1);
        assert.equal(r.coverage_pct, 0);
    });

    it('tuyến unlimited → KH vào union dù weekdays không khớp ngày nào trong kỳ', async () => {
        const m = makeMobile({
            assignments: [{ route: 12 }],
            unlimitedRoutes: [{ id: 12, unlimited: true }], // rt.mobile nay tải cờ unlimited + visit_weekdays (thứ hiệu lực)
            lines: [{ id: 1, route: 12, customer: 115, weekdays: [7], sequence: 1, active: true }],
            doneVisits: [{ customer: 115, status: 2, checkin_at: at('2026-06-01', 9) }],
            orderRows: [],
        });
        // kỳ T2–T4, line chỉ CN — nhưng tuyến unlimited nên vẫn vào lịch mọi ngày
        const r = await m.daily_kpi({ mode: 'range', from: '2026-06-01', to: '2026-06-03' });
        assert.equal(r.target.visits, 1);
        assert.equal(r.coverage_pct, 100);
    });

    it('🔺 Target chia tỷ lệ: tháng 100tr (30 ngày 6/2026), xem 1–15/6 → 50tr; xem cả tháng → 100tr', async () => {
        const fx = {
            doneVisits: [], orderRows: [],
            targets: [{ amount: 100000000, from_date: '2026-06-01', to_date: '2026-06-30' }],
        };
        const half = await makeMobile(fx).daily_kpi({ mode: 'range', from: '2026-06-01', to: '2026-06-15' });
        assert.equal(half.target.revenue, 50000000);   // 100tr × 15/30
        const full = await makeMobile(fx).daily_kpi({ mode: 'month', from: '2026-06-01', to: '2026-06-30' });
        assert.equal(full.target.revenue, 100000000);
    });

    it('🔺 Target 31 ngày xem 15 ngày → ≈48.4tr (đúng ví dụ spec); kỳ vắt 2 tháng → cộng 2 phần giao', async () => {
        const m = makeMobile({
            doneVisits: [], orderRows: [],
            targets: [
                { amount: 100000000, from_date: '2026-07-01', to_date: '2026-07-31' }, // 31 ngày
                { amount: 60000000, from_date: '2026-06-01', to_date: '2026-06-30' },  // 30 ngày
            ],
        });
        const r15 = await m.daily_kpi({ mode: 'range', from: '2026-07-01', to: '2026-07-15' });
        assert.equal(r15.target.revenue, Math.round(100000000 * 15 / 31)); // ≈ 48.39tr
        // vắt: 16/6–15/7 → 60tr×15/30 + 100tr×15/31
        const rCross = await m.daily_kpi({ mode: 'range', from: '2026-06-16', to: '2026-07-15' });
        assert.equal(rCross.target.revenue, Math.round(60000000 * 15 / 30 + 100000000 * 15 / 31));
    });

    it('validate kỳ: from>to, thiếu from/to, kỳ tương lai, >366 ngày, mode lạ → lỗi rõ', async () => {
        const m = makeMobile({ doneVisits: [], orderRows: [] });
        await assert.rejects(() => m.daily_kpi({ mode: 'range', from: '2026-06-10', to: '2026-06-01' }), /from.*sau to/);
        await assert.rejects(() => m.daily_kpi({ mode: 'range', from: '2026-06-01' }), /cần đủ from và to/);
        await assert.rejects(() => m.daily_kpi({ mode: 'range', from: '2099-01-01', to: '2099-01-31' }), /tương lai/);
        await assert.rejects(() => m.daily_kpi({ mode: 'range', from: '2025-01-01', to: '2026-06-30' }), /quá dài/);
        await assert.rejects(() => m.daily_kpi({ mode: 'week', from: '2026-06-01', to: '2026-06-07' }), /mode không hợp lệ/);
    });

    it('union lịch rỗng (không tuyến) → coverage 0, target.visits 0, không lỗi', async () => {
        const m = makeMobile({ assignments: [], doneVisits: [], orderRows: [] });
        const r = await m.daily_kpi({ mode: 'range', from: '2026-06-01', to: '2026-06-07' });
        assert.equal(r.coverage_pct, 0);
        assert.equal(r.target.visits, 0);
    });
});
