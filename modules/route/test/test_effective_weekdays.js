const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { effectiveWeekdays, isScheduledOn, scheduledLines, applyEffectiveWeekdays } = require('../lib/schedule');

/**
 * Bug 07/09/2026 — thứ cấp tuyến (visit_weekdays 2..8) bị bỏ qua. Thứ hiệu lực = dòng → tuyến → mọi ngày.
 * 09/09 — DÒNG cũng lưu 2..8 (trước đây schedule.js đọc dòng như 1..7 → [2] hiểu là T3, [8] rớt thành mọi ngày).
 * Hàm trả 1..7 iso đã quy đổi.
 */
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
    it('dòng [3] (T3, lưu 2..8) + tuyến [2] → dòng thắng → iso [2]', () => {
        assert.deepEqual(effectiveWeekdays({ weekdays: [3] }, { visit_weekdays: [2] }), [2]);
        assert.deepEqual(effectiveWeekdays({ weekdays: [2] }, { visit_weekdays: [] }), [1]); // dòng [2] = T2 → iso 1
    });
    it('🔺 dòng [8] = CN → iso [7] (trước đây rớt thành mọi ngày); dòng [1] ngoài khoảng → coi như không chỉ định', () => {
        assert.deepEqual(effectiveWeekdays({ weekdays: [8] }, { visit_weekdays: [] }), [7]);
        assert.deepEqual(effectiveWeekdays({ weekdays: [8] }, { visit_weekdays: [2] }), [7]);
        assert.deepEqual(effectiveWeekdays({ weekdays: [1] }, { visit_weekdays: [2] }), [1]); // [1] ngoài khoảng → rơi về tuyến T2
        assert.deepEqual(effectiveWeekdays({ weekdays: [2, 3, 4, 5, 6, 7, 8] }, { visit_weekdays: [2] }), []); // đủ 7 ngày = mọi ngày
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
        { id: 2, route: 10, customer: 102, weekdays: [3], active: true },     // dòng: T3 (lưu 2..8)
        { id: 3, route: 11, customer: 103, weekdays: [6], active: true },     // unlimited: mọi ngày (dòng T6 bị bỏ qua)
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
        assert.deepEqual(scheduledLines(lines, TUE).map((l) => l.id), [1, 2, 4, 6]); // không Set: dòng [6] (T6, 2..8) bị loại ở thứ Ba; dòng [3] (T3) vào
    });
    it('isScheduledOn có route → thứ hiệu lực; không có → cũ; CN theo tuyến [8]', () => {
        assert.equal(isScheduledOn({ weekdays: [] }, MON, { visit_weekdays: [2] }), true);
        assert.equal(isScheduledOn({ weekdays: [] }, TUE, { visit_weekdays: [2] }), false);
        assert.equal(isScheduledOn({ weekdays: [] }, TUE), true);
        assert.equal(isScheduledOn({ weekdays: [] }, SUN, { visit_weekdays: [8] }), true);
        assert.equal(isScheduledOn({ weekdays: [] }, MON, { visit_weekdays: [8] }), false);
    });
    it('applyEffectiveWeekdays: bản sao dòng với weekdays = thứ hiệu lực quy đổi 1..7 (DB 2..8), không mutate', () => {
        const src = [{ id: 1, route: 10, weekdays: [] }, { id: 3, route: 11, weekdays: [6] }, { id: 7, route: 12, weekdays: [8] }, { id: 8, route: 12, weekdays: [2, 4] }];
        const out = applyEffectiveWeekdays(src, routes);
        assert.deepEqual(out.map((l) => l.weekdays), [[1], [], [7], [1, 3]]); // dòng [8] → payload [7]; [2,4] → [1,3]
        assert.deepEqual(src[0].weekdays, []);
        assert.deepEqual(src[1].weekdays, [6]);
        assert.deepEqual(src[2].weekdays, [8]);
    });
    it('🔺 nhất quán 2 engine: effectiveWeekdays(line,route) == effectiveLineDays(route,line).map(d=>d-1) (ALL_DAYS ↔ [])', () => {
        const { effectiveLineDays, ALL_DAYS } = require('../lib/route_bridge');
        const WD = [[], [0], [2, 4], [8]];
        let cases = 0;
        for (const unlimited of [true, false]) for (const vw of WD) for (const lw of WD) {
            const route = { unlimited, visit_weekdays: vw }; const line = { weekdays: lw };
            const days = effectiveLineDays(route, line);
            const expect = days.length === ALL_DAYS.length ? [] : days.map((d) => d - 1);
            assert.deepEqual(effectiveWeekdays(line, route), expect, JSON.stringify({ unlimited, vw, lw }));
            cases += 1;
        }
        assert.equal(cases, 32);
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
        f.lines[0].weekdays = [3]; // KH1: T3 (dòng thắng tuyến T2; lưu 2..8)
        f.routes[1].unlimited = true; // tuyến 20 mọi ngày
        const m = makeMobile(f);
        const tue = await m.today_route({ date: TUE });
        assert.deepEqual(tue.points.map((p) => p.customer).sort(), [1, 3, 4, 5, 6]);
    });
});

/* ===================== Việc 3 · sync_bootstrap / sync_delta gửi route_lines.weekdays = THỨ HIỆU LỰC ===================== */
describe('sync: route_lines.weekdays về App = thứ hiệu lực (1..7); delta bắt thay đổi cấp tuyến', () => {
    function makeSync(fx) {
        const models = {
            'res.setting': { search: async () => [], readStr: async () => null },
            'rt.route.assignment': { search: async () => fx.assignments || [] },
            'rt.route': { search: async (d) => { const since = (d.find((x) => Array.isArray(x) && x[0] === 'updated_at') || [])[2]; const ids = (d.find((x) => Array.isArray(x) && x[0] === 'id') || [])[2]; return (fx.routes || []).filter((r) => (!ids || ids.includes(r.id)) && (!since || (r.updated_at && r.updated_at > since))); } },
            'rt.route.line': { search: async (d) => { fx._lineDoms = (fx._lineDoms || []).concat([d]); const since = (d.find((x) => Array.isArray(x) && x[0] === 'updated_at') || [])[2]; const ids = (d.find((x) => Array.isArray(x) && x[0] === 'route') || [])[2]; return (fx.lines || []).filter((l) => ids.includes(l.route) && (!since || (l.updated_at && l.updated_at > since))); } },
            'wh.customer': { search: async () => [] },
            product: { search: async () => [] }, 'product.units': { search: async () => [] }, 'rt.survey': { search: async () => [] },
            'rt.tombstone': { search: async () => [] }, 'rt.offroute': { search: async () => [] }, 'rt.customer.draft': { search: async () => [] },
            'rt.visit': { STATUS: { IN_PROGRESS: 1 }, search: async () => [] },
        };
        const db = { pool: {}, app: { logger, getContext: () => ({}) }, getModel: (n) => { if (!models[n]) throw new Error('no ' + n); return models[n]; } };
        const m = new RtMobile(db);
        m.context = { user: { id: 7 } };
        m._salable_products = async () => ({ products: [], price_source: 'fallback', price_error: null });
        return m;
    }
    const T_OLD = '2026-09-01T00:00:00.000Z', T_NEW = '2026-09-06T00:00:00.000Z', TOKEN = '2026-09-05T00:00:00.000Z';
    const fx = () => ({
        assignments: [{ route: 10 }, { route: 20 }],
        routes: [
            { id: 10, code: 'T2', name: 'Tuyến T2', active: true, unlimited: false, visit_weekdays: [2], updated_at: T_NEW }, // admin vừa đổi thứ tuyến
            { id: 20, code: 'X', name: 'Tuyến X', active: true, unlimited: false, visit_weekdays: [4, 8], updated_at: T_OLD },
        ],
        lines: [
            { id: 1, route: 10, customer: 1, weekdays: [], sequence: 1, active: true, updated_at: T_OLD },   // dòng KHÔNG đổi nhưng tuyến đổi
            { id: 2, route: 10, customer: 2, weekdays: [3], sequence: 2, active: true, updated_at: T_OLD },  // dòng ghi đè: T3 (2..8) → payload iso [2]
            { id: 3, route: 20, customer: 3, weekdays: [], sequence: 1, active: true, updated_at: T_OLD },   // tuyến không đổi, dòng không đổi
            { id: 4, route: 20, customer: 4, weekdays: [], sequence: 2, active: true, updated_at: T_NEW },   // dòng vừa đổi
        ],
    });
    it('bootstrap: weekdays = thứ hiệu lực iso — dòng rỗng + tuyến [2] → [1]; dòng [3] (T3) → [2]; tuyến [4,8] → [3,7]', async () => {
        const m = makeSync(fx());
        const r = await m.sync_bootstrap({});
        const by = Object.fromEntries(r.route_lines.map((l) => [l.id, l.weekdays]));
        assert.deepEqual(by, { 1: [1], 2: [2], 3: [3, 7], 4: [3, 7] });
        assert.equal(r.routes.length, 2);
    });
    it('delta: tuyến 10 đổi (updated_at > token) → gửi lại CẢ dòng 1 (không đổi) với thứ mới; tuyến 20 không đổi → chỉ dòng 4 vừa đổi', async () => {
        const f = fx(); const m = makeSync(f);
        const r = await m.sync_delta({ sync_token: TOKEN });
        assert.deepEqual(r.changed.routes.map((x) => x.id), [10]);
        const by = Object.fromEntries(r.changed.route_lines.map((l) => [l.id, l.weekdays]));
        assert.deepEqual(by, { 1: [1], 2: [2], 4: [3, 7] }); // dòng 3 KHÔNG (tuyến 20 + dòng đều không đổi)
        assert.equal(r.changed.route_lines.filter((l) => l.id === 1).length, 1); // khử trùng
    });
    it('delta không có tuyến đổi → không truy vấn thêm dòng theo tuyến', async () => {
        const f = fx(); f.routes[0].updated_at = T_OLD; const m = makeSync(f);
        const r = await m.sync_delta({ sync_token: TOKEN });
        assert.deepEqual(r.changed.route_lines.map((l) => l.id), [4]);
        // Không có truy vấn "toàn bộ dòng của tuyến đổi" (route IN [10] không lọc updated_at); các truy vấn khác
        // (dòng đổi theo token, phạm vi KH cho vnpost_stock) vẫn có thể có.
        const extraQuery = f._lineDoms.some((d) => {
            const ids = (d.find((x) => Array.isArray(x) && x[0] === 'route') || [])[2];
            const hasSince = d.some((x) => Array.isArray(x) && x[0] === 'updated_at');
            return !hasSince && Array.isArray(ids) && ids.length === 1 && ids[0] === 10;
        });
        assert.equal(extraQuery, false);
    });
});
