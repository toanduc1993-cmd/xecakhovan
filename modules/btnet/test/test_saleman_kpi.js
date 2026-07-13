const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { pct, totalScore, verdict, WEIGHTS } = require('../lib/kpi');
const BtnetSaleman = require('../models/bt.saleman');

describe('R-BE-3 · lib/kpi', () => {
    it('pct làm tròn 1 chữ số; den=0 → 0', () => {
        assert.equal(pct(87, 139), 62.6);
        assert.equal(pct(7000000000, 14000000000), 50);
        assert.equal(pct(5, 0), 0);
    });
    it('trọng số đúng 35/20/15/15/15', () => {
        assert.deepEqual(WEIGHTS, { k1: 0.35, k2: 0.20, k3: 0.15, k4: 0.15, k5: 0.15 });
    });
    it('totalScore = Σ pct×weight (theo AC3)', () => {
        const ks = { k1: { pct: 100 }, k2: { pct: 100 }, k3: { pct: 100 }, k4: { pct: 100 }, k5: { pct: 100 } };
        assert.equal(totalScore(ks), 100);
        assert.equal(totalScore({ k1: { pct: 50 }, k2: { pct: 0 }, k3: { pct: 0 }, k4: { pct: 0 }, k5: { pct: 0 } }), 17.5);
    });
    it('verdict ranh giới', () => {
        assert.equal(verdict(100), 'Outstanding');
        assert.equal(verdict(99.9), 'Good');
        assert.equal(verdict(85), 'Good');
        assert.equal(verdict(84.9), 'Satisfactory');
        assert.equal(verdict(70), 'Satisfactory');
        assert.equal(verdict(69.9), 'Below');
    });
});

const logger = { warn() {}, debug() {}, info() {}, error() {} };
function makeSaleman(fx = {}) {
    const ORDER_STATUS = { CONFIRMED: 20, CANCELED: 90 };
    const models = {
        'res.setting': { readInt: async (id, def) => (fx.settings && fx.settings[id] != null ? fx.settings[id] : def) },
        'sale.order': {
            STATUS: ORDER_STATUS,
            search: async (d, o) => {
                if (o && o.fields && o.fields[0] && o.fields[0].func === 'SUM') return [{ revenue: fx.k1_revenue || 0 }];
                return (fx.k2_orders || []); // k2: list {customer}
            },
            count: async () => fx.k3_total || 0,
        },
        // K2 đọc rt.* (route_membership) — routeRows [{customer_id}] cũ map thành rt_route_line
        'rt.route.assignment': { search: async () => ((fx.routeRows || []).length ? [{ saleman: 7, route: 10, from_date: null, to_date: null }] : []) },
        'rt.route.line': { search: async () => (fx.routeRows || []).map((r, i) => ({ route: 10, customer: r.customer_id, active: true, sequence: i })) },
        'wh.customer': { count: async () => fx.k4_count || 0, findById: async (id) => ({ id, username: 'other' }) },
        'bt.saleman.checkin': { search: async () => fx.k5_checkins || [] },
        user: { findById: async (id) => ({ id, username: 'other_cvkd' }) },
    };
    const db = {
        pool: { query: async () => ({ rows: [{ c: fx.k3_combo || 0 }] }) },
        app: { logger, auth: { user_can: () => fx.canManage === true } },
        getModel: (n) => { if (!models[n]) throw new Error('no ' + n); const mm = models[n]; if (!mm.columns) mm.columns = []; if (!mm.tableName) mm.tableName = n.replace(/\./g,'_'); return mm; },
    };
    const m = new BtnetSaleman(db);
    m.context = { user: { id: 7, username: 'sale7', name: 'Lanh', admin: fx.admin === true } };
    return m;
}

describe('R-BE-3 · bt.saleman.kpi_report', () => {
    it('tính đủ K1–K5 + total_score + verdict', async () => {
        const m = makeSaleman({
            settings: { 'bt.saleman.kpi_k1_target': 14000000000, 'bt.saleman.kpi_k4_target': 15, 'bt.saleman.kpi_k5_target_wards': 9 },
            k1_revenue: 7000000000,                 // K1: 7tỷ/14tỷ = 50%
            routeRows: [{ customer_id: 1 }, { customer_id: 2 }, { customer_id: 3 }], // K2 total 3
            k2_orders: [{ customer: 1 }, { customer: 2 }, { customer: 1 }],          // K2 active 2 → 66.7%
            k3_total: 10, k3_combo: 4,              // K3 40%
            k4_count: 18,                            // K4 18/15 = 120%
            k5_checkins: [{ customer_id: 50 }, { customer_id: 51 }], // K5 2/9 = 22.2%
        });
        const r = await m.kpi_report({ start_date: '2026-06-01', end_date: '2026-06-30' });
        assert.equal(r.k1.pct, 50);
        assert.equal(r.k2.actual_count, 2);
        assert.equal(r.k2.total_count, 3);
        assert.equal(r.k2.pct, 66.7);
        assert.equal(r.k3.combo_orders, 4);
        assert.equal(r.k3.pct, 40);
        assert.equal(r.k4.pct, 120);
        assert.equal(r.k5.visited_wards, 2);
        assert.equal(r.k5.pct, 22.2);
        // total = .35*50+.20*66.7+.15*40+.15*120+.15*22.2 = 17.5+13.34+6+18+3.33 = 58.2
        assert.equal(r.total_score, 58.2);
        assert.equal(r.verdict, 'Below');
    });

    it('degrade: thiếu dữ liệu order → K1-K4 = 0, vẫn trả verdict', async () => {
        const m = makeSaleman({ settings: { 'bt.saleman.kpi_k1_target': 14000000000, 'bt.saleman.kpi_k4_target': 15, 'bt.saleman.kpi_k5_target_wards': 9 } });
        // ép sale.order ném lỗi
        m.db.getModel('sale.order').search = async () => { throw new Error('no sale_order'); };
        m.db.getModel('sale.order').count = async () => { throw new Error('no sale_order'); };
        const r = await m.kpi_report({});
        assert.equal(r.k1.actual, 0);
        assert.equal(r.k1.pct, 0);
        assert.equal(typeof r.verdict, 'string');
    });

    it('ASM gating: non-admin xem CVKD khác → chặn', async () => {
        const m = makeSaleman({ canManage: false });
        await assert.rejects(() => m.kpi_report({ saleman_id: 99 }), /Không có quyền/);
    });

    it('ASM: admin xem CVKD khác → cho phép (resolve username)', async () => {
        const m = makeSaleman({ admin: true, settings: {} });
        const r = await m.kpi_report({ saleman_id: 99 });
        assert.ok(r.total_score != null);
    });
});
