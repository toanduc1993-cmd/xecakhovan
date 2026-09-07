const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { effectiveWeekdays, isScheduledOn, scheduledLines, applyEffectiveWeekdays } = require('../lib/schedule');

/** Bug 07/09/2026 — thứ cấp tuyến (visit_weekdays 2..8) bị bỏ qua. Thứ hiệu lực = dòng → tuyến (2..8→1..7) → mọi ngày. */
const MON = '2026-09-07'; // thứ Hai (iso 1)
const TUE = '2026-09-08';
const SUN = '2026-09-13';

describe('effectiveWeekdays(line, route)', () => {
    it('dòng rỗng + tuyến [2] → chỉ T2 (iso [1])', () => {
        assert.deepEqual(effectiveWeekdays({ weekdays: [] }, { visit_weekdays: [2] }), [1]);
    });
    it('tuyến [8] → CN (iso [7]) — quy đổi 2..8 → 1..7 đúng biên', () => {
        assert.deepEqual(effectiveWeekdays({ weekdays: [] }, { visit_weekdays: [8] }), [7]);
        assert.deepEqual(effectiveWeekdays({}, { visit_weekdays: [2, 4, 8] }), [1, 3, 7]);
        assert.deepEqual(effectiveWeekdays({}, { visit_weekdays: ['3', '3', 9, 1] }), [2]); // lọc ngoài khoảng, khử trùng, ép số
    });
    it('dòng [3] + tuyến [2] → dòng thắng (T3)', () => {
        assert.deepEqual(effectiveWeekdays({ weekdays: [3] }, { visit_weekdays: [2] }), [3]);
    });
    it('tuyến unlimited → mọi ngày ([]) dù dòng/tuyến có thứ', () => {
        assert.deepEqual(effectiveWeekdays({ weekdays: [3] }, { unlimited: true, visit_weekdays: [2] }), []);
    });
    it('cả hai rỗng / tuyến null / tuyến [0] → mọi ngày (hành vi cũ)', () => {
        assert.deepEqual(effectiveWeekdays({ weekdays: [] }, { visit_weekdays: [] }), []);
        assert.deepEqual(effectiveWeekdays({}, null), []);
        assert.deepEqual(effectiveWeekdays({ weekdays: null }, { visit_weekdays: [0] }), []);
        assert.deepEqual(effectiveWeekdays({ weekdays: [0] }, { visit_weekdays: [2] }), [1]); // dòng [0] = không chỉ định → rơi về tuyến
    });
});

describe('isScheduledOn / scheduledLines với thứ hiệu lực', () => {
    const routes = { 10: { unlimited: false, visit_weekdays: [2] }, 11: { unlimited: true }, 12: { visit_weekdays: [] } };
    const lines = [
        { id: 1, route: 10, customer: 101, weekdays: [], active: true },      // theo tuyến: T2
        { id: 2, route: 10, customer: 102, weekdays: [2], active: true },     // dòng: T3
        { id: 3, route: 11, customer: 103, weekdays: [5], active: true },     // unlimited: mọi ngày
        { id: 4, route: 12, customer: 104, weekdays: [], active: true },      // chưa cấu hình: mọi ngày
        { id: 5, route: 10, customer: 105, weekdays: [], active: false },     // inactive
        { id: 6, route: 99, customer: 106, weekdays: [], active: true },      // tuyến không có trong map → mọi ngày
    ];
    it('thứ Hai: dòng theo tuyến T2 vào lịch; dòng T3 không; unlimited/chưa cấu hình vào', () => {
        assert.deepEqual(scheduledLines(lines, MON, routes).map((l) => l.id), [1, 3, 4, 6]);
    });
    it('thứ Ba: dòng theo tuyến T2 KHÔNG vào; dòng T3 vào', () => {
        assert.deepEqual(scheduledLines(lines, TUE, routes).map((l) => l.id), [2, 3, 4, 6]);
    });
    it('🔺 kịch bản bug: sale 132 điểm ở nhiều tuyến, tuyến T2 có 2 điểm → thứ Hai chỉ 2 (+tuyến chưa cấu hình), không cộng dồn', () => {
        const many = [];
        for (let i = 0; i < 130; i++) many.push({ id: 100 + i, route: 20, customer: 1000 + i, weekdays: [], active: true }); // tuyến T4
        const t2 = [{ id: 1, route: 10, customer: 1, weekdays: [], active: true }, { id: 2, route: 10, customer: 2, weekdays: [], active: true }];
        const r = { 10: { visit_weekdays: [2] }, 20: { visit_weekdays: [4] } };
        assert.equal(scheduledLines([...many, ...t2], MON, r).length, 2);
        assert.equal(scheduledLines([...many, ...t2], TUE, r).length, 0);
        assert.equal(scheduledLines([...many, ...t2], '2026-09-09', r).length, 130); // thứ Tư
    });
    it('chữ ký cũ (Set unlimited) giữ nguyên hành vi: chỉ xét weekdays cấp dòng + tuyến unlimited', () => {
        assert.deepEqual(scheduledLines(lines, TUE, new Set([11])).map((l) => l.id), [1, 2, 3, 4, 6]); // dòng rỗng → mọi ngày (cũ)
        assert.deepEqual(scheduledLines(lines, TUE).map((l) => l.id), [1, 2, 4, 6]); // không Set: dòng [5] (T6) bị loại ở thứ Ba
    });
    it('isScheduledOn có route → thứ hiệu lực; không có → cũ; CN theo tuyến [8]', () => {
        assert.equal(isScheduledOn({ weekdays: [] }, MON, { visit_weekdays: [2] }), true);
        assert.equal(isScheduledOn({ weekdays: [] }, TUE, { visit_weekdays: [2] }), false);
        assert.equal(isScheduledOn({ weekdays: [] }, TUE), true);
        assert.equal(isScheduledOn({ weekdays: [] }, SUN, { visit_weekdays: [8] }), true);
        assert.equal(isScheduledOn({ weekdays: [] }, MON, { visit_weekdays: [8] }), false);
    });
    it('applyEffectiveWeekdays: bản sao dòng với weekdays = thứ hiệu lực (1..7), không mutate', () => {
        const src = [{ id: 1, route: 10, weekdays: [] }, { id: 3, route: 11, weekdays: [5] }];
        const out = applyEffectiveWeekdays(src, routes);
        assert.deepEqual(out.map((l) => l.weekdays), [[1], []]);
        assert.deepEqual(src[0].weekdays, []);
        assert.deepEqual(src[1].weekdays, [5]);
    });
});

/* ===================== rt.mobile: today_route + union kỳ dùng thứ hiệu lực (kịch bản bug 07/09) ===================== */
const RtMobile = require('../models/rt.mobile');
const logger = { info() {}, debug() {}, warn() {}, error() {} };
function makeMobile(fx) {
    const models = {
        'res.setting': { search: async () => [], readStr: async () => null },
        'rt.route.assignment': { search: async () => fx.assignments || [] },
        'rt.route.line': { search: async () => fx.lines || [] },
        'rt.route': { search: async (d, o) => { fx._routeOpts = o; fx._routeDom = d; return fx.routes || []; } },
        'wh.customer': { search: async (d) => { const ids = (d.find((x) => Array.isArray(x) && x[0] === 'id') || [])[2]; return (fx.customers || []).filter((c) => !ids || ids.includes(c.id)); } },
        'rt.visit': { STATUS: { IN_PROGRESS: 1 }, search: async () => [] },
        'bt.target': { search: async () => [] },
    };
    const db = { pool: {}, app: { logger, getContext: () => ({}) }, getModel: (n) => { if (!models[n]) throw new Error('no ' + n); return models[n]; } };
    const m = new RtMobile(db);
    m.context = { user: { id: 7 } };
    return m;
}
describe('🔺 rt.mobile.today_route / _scheduled_union_customers theo thứ hiệu lực', () => {
    // Sale: tuyến 10 "Cao Thị Việt-T2" visit_weekdays [2] (2 điểm) + tuyến 20 T4 [4] (3 điểm) + tuyến 30 chưa cấu hình (1 điểm)
    const fx = () => ({
        assignments: [{ route: 10 }, { route: 20 }, { route: 30 }],
        routes: [{ id: 10, unlimited: false, visit_weekdays: [2], active: true }, { id: 20, unlimited: false, visit_weekdays: [4], active: true }, { id: 30, unlimited: false, visit_weekdays: [], active: true }],
        lines: [
            { id: 1, route: 10, customer: 1, weekdays: [], sequence: 1, active: true },
            { id: 2, route: 10, customer: 2, weekdays: [], sequence: 2, active: true },
            { id: 3, route: 20, customer: 3, weekdays: [], sequence: 1, active: true },
            { id: 4, route: 20, customer: 4, weekdays: [], sequence: 2, active: true },
            { id: 5, route: 20, customer: 5, weekdays: [], sequence: 3, active: true },
            { id: 6, route: 30, customer: 6, weekdays: [], sequence: 1, active: true },
        ],
        customers: [1, 2, 3, 4, 5, 6].map((id) => ({ id, name: 'KH' + id })),
    });
    it('thứ Hai → chỉ 2 điểm tuyến T2 (+1 tuyến chưa cấu hình), KHÔNG cộng dồn 6; thứ Ba → chỉ tuyến chưa cấu hình', async () => {
        const f = fx(); const m = makeMobile(f);
        const mon = await m.today_route({ date: MON });
        assert.deepEqual(mon.points.map((p) => p.customer).sort(), [1, 2, 6]);
        assert.deepEqual(f._routeOpts.fields, ['id', 'unlimited', 'visit_weekdays', 'active']); // 1 truy vấn kèm cờ + thứ tuyến
        const tue = await m.today_route({ date: TUE });
        assert.deepEqual(tue.points.map((p) => p.customer), [6]);
        const wed = await m.today_route({ date: '2026-09-09' });
        assert.deepEqual(wed.points.map((p) => p.customer).sort(), [3, 4, 5, 6]);
    });
    it('mục tiêu ngày (_kpi_target.visits) = số điểm tuyến hôm nay theo thứ hiệu lực', async () => {
        const m = makeMobile(fx());
        assert.equal((await m._kpi_target(MON)).visits, 3);
        assert.equal((await m._kpi_target(TUE)).visits, 1);
    });
    it('union kỳ T2–T3: KH tuyến T2 + tuyến chưa cấu hình; KH tuyến T4 KHÔNG vào', async () => {
        const moment = require('moment');
        const m = makeMobile(fx());
        const u = await m._scheduled_union_customers(moment(MON), moment(TUE));
        assert.deepEqual([...u].sort(), [1, 2, 6]);
    });
    it('dòng có weekdays riêng thắng tuyến; tuyến unlimited → mọi ngày', async () => {
        const f = fx();
        f.lines[0].weekdays = [2]; // KH1: T3 (dòng thắng tuyến T2)
        f.routes[1].unlimited = true; // tuyến 20 mọi ngày
        const m = makeMobile(f);
        const tue = await m.today_route({ date: TUE });
        assert.deepEqual(tue.points.map((p) => p.customer).sort(), [1, 3, 4, 5, 6]);
    });
});
