const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { effectiveLineDays, selectLinesForDay, countByDay, ALL_DAYS } = require('../lib/route_bridge');

describe('route_bridge · effectiveLineDays (đọc thẳng rt.*)', () => {
    it('tuyến unlimited → mọi ngày, bỏ qua weekdays line', () => {
        assert.deepEqual(effectiveLineDays({ unlimited: true, visit_weekdays: [3] }, { weekdays: [2] }), ALL_DAYS);
    });
    it('line có weekdays riêng, tuyến không giới hạn ngày → dùng weekdays line', () => {
        assert.deepEqual(effectiveLineDays({ unlimited: false, visit_weekdays: [] }, { weekdays: [2, 4] }), [2, 4]);
    });
    it('line không có weekdays → theo visit_weekdays cấp tuyến', () => {
        assert.deepEqual(effectiveLineDays({ unlimited: false, visit_weekdays: [3, 5] }, { weekdays: [] }), [3, 5]);
    });
    it('line không weekdays, tuyến không visit_weekdays → mọi ngày', () => {
        assert.deepEqual(effectiveLineDays({ unlimited: false, visit_weekdays: [] }, { weekdays: [] }), ALL_DAYS);
    });
    it('line weekdays GIAO visit_weekdays cấp tuyến', () => {
        assert.deepEqual(effectiveLineDays({ unlimited: false, visit_weekdays: [4, 6, 7] }, { weekdays: [2, 4, 6] }), [4, 6]);
    });
    it('weekdays chứa 0 = không giới hạn', () => {
        assert.deepEqual(effectiveLineDays({ unlimited: false, visit_weekdays: [] }, { weekdays: [0] }), ALL_DAYS);
    });
});

describe('route_bridge · selectLinesForDay (khử trùng + lọc active/ngày)', () => {
    const routeById = {
        10: { id: 10, unlimited: false, visit_weekdays: [], active: true },
        11: { id: 11, unlimited: false, visit_weekdays: [], active: false }, // tuyến khoá
    };
    const lines = [
        { route: 10, customer: 1, weekdays: [2, 4], sequence: 3, active: true },
        { route: 10, customer: 1, weekdays: [2], sequence: 1, active: true },   // trùng KH1 → giữ seq 1
        { route: 10, customer: 2, weekdays: [3], sequence: 2, active: true },   // chỉ T3
        { route: 10, customer: 3, weekdays: [2], sequence: 5, active: false },  // line khoá → bỏ
        { route: 11, customer: 4, weekdays: [2], sequence: 1, active: true },   // tuyến khoá → bỏ
    ];
    it('ngày T2 (2): chỉ KH1, sequence nhỏ nhất, sắp theo sequence', () => {
        assert.deepEqual(selectLinesForDay(routeById, lines, 2), [{ customer: 1, sequence: 1 }]);
    });
    it('ngày T3 (3): chỉ KH2', () => {
        assert.deepEqual(selectLinesForDay(routeById, lines, 3), [{ customer: 2, sequence: 2 }]);
    });
    it('ngày T6 (6): rỗng', () => {
        assert.deepEqual(selectLinesForDay(routeById, lines, 6), []);
    });
});

describe('route_bridge · countByDay', () => {
    it('đếm KH distinct mỗi ngày 2..8', () => {
        const routeById = { 10: { id: 10, unlimited: false, visit_weekdays: [], active: true } };
        const lines = [
            { route: 10, customer: 1, weekdays: [2, 4], sequence: 1, active: true },
            { route: 10, customer: 2, weekdays: [2], sequence: 2, active: true },
            { route: 10, customer: 3, weekdays: [3], sequence: 3, active: true },
        ];
        const c = countByDay(routeById, lines);
        assert.equal(c[2], 2); assert.equal(c[3], 1); assert.equal(c[4], 1);
        assert.equal(c[5], 0); assert.equal(c[8], 0);
    });
});
