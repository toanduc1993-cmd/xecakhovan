const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const RtDashboard = require('../models/rt.dashboard');
const BtnetSaleman = require('../../btnet/models/bt.saleman');
const rtauth = require('../auth');

/** C4 (đợt 2) — Giám sát trên App cho quản lý: team_overview/team_sales + lọc theo chủ hàng (owner). */
const logger = { info() {}, debug() {}, warn() {}, error() {} };
const dom = (d, field, op) => ((d || []).filter(Array.isArray).find((x) => x[0] === field && (!op || x[1] === op)) || [])[2];

const NOW = new Date();
const TODAY = NOW.toISOString().slice(0, 10);
function makeDash(fx = {}) {
    const captured = {};
    const models = {
        'res.setting': { readInt: async (id, def) => (id === 'route.staff_online_threshold_min' ? 15 : def) },
        'wh.storer.user': { search: async (d) => { captured.storerDom = d; return (fx.storerLinks || []).filter((l) => l.storer === dom(d, 'storer', '=')); } },
        'user': { search: async (d) => {
            const parties = dom(d, 'party_id', 'IN'); const ids = dom(d, 'id', 'IN');
            return (fx.users || []).filter((u) => (!parties || parties.includes(u.party_id)) && (!ids || ids.includes(u.id)));
        } },
        'rt.route.assignment': { search: async () => fx.assigns || [] },
        'rt.route': { search: async () => fx.routes || [] },
        'rt.route.line': { search: async () => fx.lines || [] },
        'rt.track': { search: async () => fx.tracks || [] },
        'bt.saleman.checkin': { search: async (d) => { captured.checkinDom = d; const ids = dom(d, 'saleman_id', 'IN'); return (fx.checkins || []).filter((c) => !ids || ids.includes(c.saleman_id)); } },
        'sale.order': {
            STATUS: { CANCELED: 90 },
            search: async (d) => { captured.orderDom = d; const names = dom(d, 'created_by', 'IN'); return (fx.orderAgg || []).filter((o) => names.includes(o.created_by)); },
        },
    };
    const db = { pool: {}, app: { logger, getContext: () => ({}) }, getModel: (n) => { if (!models[n]) throw new Error('no ' + n); return models[n]; } };
    const m = new RtDashboard(db);
    m.context = { user: { id: 1, admin: true } };
    m._captured = captured;
    return m;
}
// Đội: sale 7 (chủ hàng 73), sale 8 (chủ hàng 81), sale 9 (chủ hàng 73, chỉ có phân công, chưa hoạt động)
const FX = () => ({
    storerLinks: [{ storer: 73, party: 700 }, { storer: 73, party: 900 }, { storer: 81, party: 800 }],
    users: [{ id: 7, username: 'sale7', name: 'Bảy', party_id: 700 }, { id: 8, username: 'sale8', name: 'Tám', party_id: 800 }, { id: 9, username: 'sale9', name: 'Chín', party_id: 900 }],
    assigns: [{ route: 10, saleman: 7, from_date: null, to_date: null }, { route: 11, saleman: 8, from_date: null, to_date: null }, { route: 12, saleman: 9, from_date: null, to_date: null }],
    routes: [{ id: 10, unlimited: true }, { id: 11, unlimited: true }, { id: 12, unlimited: true }],
    lines: [{ route: 10, customer: 1, active: true }, { route: 10, customer: 2, active: true }, { route: 11, customer: 3, active: true }, { route: 12, customer: 4, active: true }],
    tracks: [{ saleman: 7, at: NOW, lat: 21, lng: 105, saleman_name: 'Bảy' }, { saleman: 8, at: new Date(NOW.getTime() - 3600 * 1000), lat: 22, lng: 106 }],
    checkins: [{ saleman_id: 7, customer_id: 1, checkin_at: NOW }, { saleman_id: 7, customer_id: 1, checkin_at: NOW }, { saleman_id: 8, customer_id: 3, checkin_at: NOW }],
    orderAgg: [{ created_by: 'sale7', orders: '2', revenue: '500000' }, { created_by: 'sale8', orders: '1', revenue: '100000' }],
});

describe('C4 · rt.dashboard._owner_saleman_ids', () => {
    it('không owner → null (không lọc); owner có user → ids; owner không ai gán → []', async () => {
        const m = makeDash(FX());
        assert.equal(await m._owner_saleman_ids(null), null);
        assert.equal(await m._owner_saleman_ids(''), null);
        assert.deepEqual((await m._owner_saleman_ids(73)).sort(), [7, 9]);
        assert.deepEqual(await m._owner_saleman_ids('81'), [8]);
        assert.deepEqual(await m._owner_saleman_ids(999), []);
        assert.deepEqual(await m._owner_saleman_ids('abc'), []); // owner rác → rỗng, không lộ
        assert.deepEqual(await m._owner_saleman_ids(0), []);
    });
    it('owner rác ("abc") → monitor_board/team_overview rỗng, KHÔNG rơi về "không lọc"', async () => {
        const m = makeDash(FX());
        assert.equal((await m.monitor_board({ owner: 'abc' })).staff.length, 0);
        assert.equal((await m.team_overview({ date: TODAY, owner: 'abc' })).sales_total, 0);
    });
});

describe('C4 · team_overview / team_sales — tổng hợp đội, lọc owner, số khớp monitor_board', () => {
    it('không owner → cả đội: 3 sale, 2 hoạt động, kế hoạch 4, đã thăm 2 (distinct KH), 3 check-in, 3 đơn', async () => {
        const m = makeDash(FX());
        const r = await m.team_overview({ date: TODAY });
        assert.equal(r.sales_total, 3);
        assert.equal(r.sales_active, 2);   // 7 (check-in) + 8 (check-in) — 9 chỉ có kế hoạch
        assert.equal(r.sales_online, 1);   // 7 track vừa xong; 8 track 1h trước
        assert.equal(r.visit_plan, 4);
        assert.equal(r.visit_done, 2);     // 7: KH1 (2 lần check-in đếm 1) · 8: KH3
        assert.equal(r.checkins, 3);
        assert.equal(r.orders, 3);
        assert.equal(r.revenue, 600000);
        assert.equal(r.owner, null);
    });
    it('owner=73 → chỉ sale 7 + 9; đơn lọc thêm sale_order.owner=73', async () => {
        const m = makeDash(FX());
        const r = await m.team_overview({ date: TODAY, owner: 73 });
        assert.equal(r.sales_total, 2);
        assert.equal(r.visit_plan, 3);     // KH1, KH2 (sale 7) + KH4 (sale 9)
        assert.equal(r.visit_done, 1);
        assert.equal(r.orders, 2);
        assert.equal(r.revenue, 500000);
        assert.deepEqual(dom(m._captured.orderDom, 'owner', '='), 73);
        assert.deepEqual(dom(m._captured.orderDom, 'created_by', 'IN').sort(), ['sale7', 'sale9']);
    });
    it('owner không có sale → rỗng, không lộ số của người khác', async () => {
        const m = makeDash(FX());
        const r = await m.team_overview({ date: TODAY, owner: 999 });
        assert.deepEqual([r.sales_total, r.visit_plan, r.visit_done, r.orders], [0, 0, 0, 0]);
    });
    it('team_sales: dòng từng người (không id thô làm tên), online trước, KPI % soft-fail → null', async () => {
        const m = makeDash(FX());
        const r = await m.team_sales({ date: TODAY, owner: 73 });
        assert.equal(r.total, 2);
        assert.equal(r.rows[0].saleman, 7); // online lên đầu
        const s7 = r.rows[0];
        assert.equal(s7.name, 'Bảy');
        assert.equal(s7.visit_plan, 2);
        assert.equal(s7.visit_done, 1);
        assert.equal(s7.orders, 2);
        assert.equal(s7.revenue, 500000);
        assert.equal(s7.online, true);
        assert.ok(s7.last_checkin_at);
        assert.equal(s7.kpi_pct, null); // module kpi không có trong mock → soft-fail
        const s9 = r.rows[1];
        assert.equal(s9.active, false);
        assert.equal(s9.visit_plan, 1);
        assert.equal(s9.last_at, null);
    });
    it('số từng người KHỚP monitor_board cùng ngày (cùng nguồn): visit_plan/visit_done/orders/revenue', async () => {
        const m = makeDash(FX());
        const board = await m.monitor_board({ date: TODAY });
        const team = await m.team_sales({ date: TODAY });
        for (const b of board.staff) {
            const t = team.rows.find((x) => x.saleman === b.saleman);
            assert.deepEqual([t.visit_plan, t.visit_done, t.orders, t.revenue], [b.visit_plan, b.visit_done, b.order_done, b.revenue_done], 'sale ' + b.saleman);
        }
    });
    it('ngày không hợp lệ → lỗi rõ', async () => {
        await assert.rejects(() => makeDash(FX()).team_overview({ date: 'xx' }), /Ngày không hợp lệ/);
    });
});

describe('C4 · monitor_board / staff_locations / checkin_points nhận owner', () => {
    it('monitor_board(owner=81) chỉ sale 8; staff_locations(owner=73) chỉ sale 7', async () => {
        const m = makeDash(FX());
        const b = await m.monitor_board({ owner: 81 });
        assert.deepEqual(b.staff.map((s) => s.saleman), [8]);
        assert.deepEqual(dom(m._captured.orderDom, 'owner', '='), 81);
        const s = await m.staff_locations({ owner: 73 });
        assert.deepEqual(s.staff.map((x) => x.saleman), [7]);
        assert.equal((await m.staff_locations({})).staff.length, 2);
    });
    it('checkin_points(owner): saleman_id IN tập sale của owner; owner rỗng sale → []', async () => {
        const fx = FX(); fx.checkins = fx.checkins.map((c) => Object.assign({ lat: 21, lng: 105 }, c));
        const m = makeDash(fx);
        const pts = await m.checkin_points({ owner: 73 });
        assert.equal(pts.length, 2);
        assert.deepEqual(dom(m._captured.checkinDom, 'saleman_id', 'IN').sort(), [7, 9]);
        assert.deepEqual(await m.checkin_points({ owner: 999 }), []);
        assert.equal((await m.checkin_points({})).length, 3);
    });
});

describe('C4 · bt.saleman alias + quyền rt_monitor', () => {
    it('team_overview/team_sales/monitor_board/... đăng ký quyền MONITOR (không phải MOBILE)', () => {
        const m = new BtnetSaleman({ pool: {}, app: { logger, getContext: () => ({}) }, getModel: () => ({ columns: [], tableName: 'x' }) });
        const p = m.permissions();
        for (const k of ['team_overview', 'team_sales', 'monitor_board', 'staff_locations', 'checkin_points', 'timesheet']) {
            assert.equal(p[k], rtauth.MONITOR, k);
        }
        assert.notEqual(p.team_overview, rtauth.MOBILE);
    });
    it('alias chuyển arg { date, owner } nguyên vẹn sang rt.dashboard', async () => {
        const calls = {};
        const dash = { team_overview: async (a) => { calls.o = a; return { ok: 1 }; }, team_sales: async (a) => { calls.s = a; return { ok: 2 }; } };
        const m = new BtnetSaleman({ pool: {}, app: { logger, getContext: () => ({}) }, getModel: (n) => (n === 'rt.dashboard' ? dash : { columns: [], tableName: 'x' }) });
        m.context = { user: { id: 11 } };
        assert.deepEqual(await m.team_overview({ date: TODAY, owner: 73 }), { ok: 1 });
        assert.deepEqual(calls.o, { date: TODAY, owner: 73 });
        await m.team_sales({ owner: 81 });
        assert.deepEqual(calls.s, { owner: 81 });
    });
    it('timesheet(owner): quản lý lọc saleman IN tập sale của owner; owner không ai → []', async () => {
        const captured = {};
        const models = {
            'rt.dashboard': { _owner_saleman_ids: async (o) => (Number(o) === 73 ? [7, 9] : []) },
            'rt.attendance': { search: async (d) => { captured.dom = d; return [{ saleman: 7, type: 'shift', worked_minutes: 60 }]; } },
        };
        const m = new BtnetSaleman({ pool: {}, app: { logger, getContext: () => ({}) }, getModel: (n) => models[n] || { columns: [], tableName: 'x' } });
        m.context = { user: { id: 11, admin: true } };
        const r = await m.timesheet({ start_date: '2026-09-01', end_date: '2026-09-30', owner: 73 });
        assert.deepEqual(dom(captured.dom, 'saleman', 'IN'), [7, 9]);
        assert.equal(r[0].saleman, 7);
        assert.deepEqual(await m.timesheet({ owner: 999 }), []);
    });
});
