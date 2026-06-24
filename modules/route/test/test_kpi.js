const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { pathDistanceMeters } = require('../lib/geo');
const RtMobile = require('../models/rt.mobile');

describe('E-BE-7 · lib/geo.pathDistanceMeters', () => {
    it('cộng haversine các điểm liên tiếp', () => {
        const pts = [
            { lat: 21.0376, lng: 105.7825 },
            { lat: 21.0386, lng: 105.7835 },
            { lat: 21.0396, lng: 105.7845 },
        ];
        const d = pathDistanceMeters(pts);
        assert.ok(d > 0);
        // 2 đoạn ~ bằng nhau → xấp xỉ gấp đôi 1 đoạn
        const seg = pathDistanceMeters(pts.slice(0, 2));
        assert.ok(Math.abs(d - 2 * seg) < seg * 0.1);
    });
    it('ít hơn 2 điểm → 0', () => {
        assert.equal(pathDistanceMeters([{ lat: 1, lng: 1 }]), 0);
        assert.equal(pathDistanceMeters([]), 0);
    });
});

const logger = { info() {}, debug() {}, warn() {}, error() {} };
function makeMobile(fx) {
    const models = {
        'res.setting': { search: async () => [] },
        'rt.route.assignment': { search: async () => fx.assignments || [] },
        'rt.route.line': { search: async () => fx.lines || [] },
        'wh.customer': { search: async () => fx.customers || [] },
        'rt.visit': { search: async (d) => {
            // phân biệt truy vấn DONE-today (daily_kpi) vs các truy vấn khác (today_route)
            const hasStatus2 = d.some((x) => Array.isArray(x) && x[0] === 'status' && x[2] === 2);
            return hasStatus2 ? (fx.doneVisits || []) : (fx.visits || []);
        } },
        'rt.track': { search: async () => fx.track || [] },
        'bt.target': { search: async () => fx.targets || [] },
        'sale.order': {
            STATUS: { CONFIRMED: 2, CANCELED: 31 },
            search: async () => [{ revenue: fx.revenue || 0, orders: fx.orders || 0 }],
        },
    };
    const db = {
        pool: {}, app: { logger, getContext: () => ({}) },
        getModel: (n) => { if (!models[n]) throw new Error('no ' + n); const mm = models[n]; if (!mm.columns) mm.columns = []; if (!mm.tableName) mm.tableName = n.replace(/\./g, '_'); return mm; },
    };
    const m = new RtMobile(db);
    m.context = { user: { id: 7, username: 'sale7' } };
    return m;
}

describe('E-BE-7 · rt.mobile.daily_kpi (mock db)', () => {
    it('tổng hợp revenue/orders/visits/coverage/target/track', async () => {
        const m = makeMobile({
            assignments: [{ route: 12 }],
            lines: [
                { id: 101, route: 12, customer: 115, weekdays: [1], sequence: 1, active: true },
                { id: 102, route: 12, customer: 116, weekdays: [1], sequence: 2, active: true },
            ],
            customers: [{ id: 115, address_lat: 21, address_lng: 105 }, { id: 116, address_lat: 21.01, address_lng: 105.01 }],
            doneVisits: [{ customer: 115, status: 2, checkin_at: '2026-06-01T03:00:00Z' }],
            revenue: 1500000, orders: 3,
            targets: [{ amount: 5000000, from_date: '2026-06-01', to_date: '2026-06-30' }],
            track: [{ lat: 21.0376, lng: 105.7825 }, { lat: 21.0396, lng: 105.7845 }],
        });
        const r = await m.daily_kpi({ date: '2026-06-01' }); // Monday → 2 điểm lịch
        assert.equal(r.revenue, 1500000);
        assert.equal(r.orders, 3);
        assert.equal(r.visits, 1);
        assert.equal(r.coverage_pct, 50); // 1/2 điểm
        assert.equal(r.target.revenue, 5000000);
        assert.equal(r.target.visits, 2);
        assert.ok(r.track_distance_m > 0);
    });

    it('không có điểm lịch → coverage 0, không lỗi', async () => {
        const m = makeMobile({ assignments: [], revenue: 0, orders: 0 });
        const r = await m.daily_kpi({ date: '2026-06-01' });
        assert.equal(r.coverage_pct, 0);
        assert.equal(r.visits, 0);
    });
});
