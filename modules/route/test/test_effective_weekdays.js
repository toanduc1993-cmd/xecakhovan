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
