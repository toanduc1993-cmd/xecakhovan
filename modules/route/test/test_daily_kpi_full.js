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
