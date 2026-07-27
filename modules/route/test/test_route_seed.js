const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { groupFlat, seedRtFromFlat } = require('../lib/route_seed');
const { migrate, loadLegacyRows } = require('../scripts/migrate-bt-to-rt');

// Mock db có STATE để kiểm idempotency (chạy lại không nhân bản).
function makeDb(initial = {}) {
    const st = { routes: [], assigns: [], lines: [], btRows: initial.btRows || [], _id: 1 };
    const matchVal = (rec, dom) => dom.every(([f, op, v]) => rec[f] === v);
    const models = {
        'rt.route': {
            first: async (dom) => st.routes.find((r) => matchVal(r, dom)) || null,
            write: async (a) => { const r = { id: st._id++, ...a }; st.routes.push(r); return r; },
        },
        'rt.route.assignment': {
            first: async (dom) => st.assigns.find((r) => matchVal(r, dom)) || null,
            write: async (a) => { const r = { id: st._id++, ...a }; st.assigns.push(r); return r; },
            search: async () => st.assigns.map((a) => ({ saleman: a.saleman })),
        },
        'rt.route.line': {
            first: async (dom) => st.lines.find((r) => matchVal(r, dom)) || null,
            write: async (a) => {
                if (a.id != null) { const l = st.lines.find((x) => x.id === a.id); Object.assign(l, a); return l; }
                const r = { id: st._id++, ...a }; st.lines.push(r); return r;
            },
        },
        'bt.saleman.route': {
            search: async () => st.btRows,
        },
    };
    return { _st: st, getModel: (n) => models[n], log() {} };
}

describe('route_seed · groupFlat', () => {
    it('gộp ngày của 1 KH thành tập, sequence = nhỏ nhất; bỏ ngày ngoài 2..8', () => {
        const g = groupFlat([
            { saleman_id: 7, customer_id: 100, day_of_week: 4, sequence: 3 },
            { saleman_id: 7, customer_id: 100, day_of_week: 2, sequence: 1 },
            { saleman_id: 7, customer_id: 100, day_of_week: 9, sequence: 5 }, // ngoài khoảng → bỏ
            { saleman_id: 7, customer_id: 200, day_of_week: 3, sequence: 2 },
        ]);
        const c100 = g.get(7).get(100);
        assert.deepEqual([...c100.days].sort(), [2, 4]);
        assert.equal(c100.sequence, 1);
        assert.equal(g.get(7).size, 2);
    });
    it('bỏ bản ghi thiếu saleman/customer', () => {
        const g = groupFlat([{ saleman_id: null, customer_id: 1, day_of_week: 2 }, { saleman_id: 7, customer_id: null, day_of_week: 2 }]);
        assert.equal(g.size, 0);
    });
});

describe('route_seed · seedRtFromFlat', () => {
    const rows = [
        { saleman_id: 7, customer_id: 100, day_of_week: 2, sequence: 1 },
        { saleman_id: 7, customer_id: 100, day_of_week: 4, sequence: 1 },
        { saleman_id: 7, customer_id: 200, day_of_week: 2, sequence: 2 },
        { saleman_id: 9, customer_id: 300, day_of_week: 3, sequence: 1 },
    ];
    it('DRY-RUN: chỉ đếm, KHÔNG ghi', async () => {
        const db = makeDb();
        const r = await seedRtFromFlat(db, rows, { apply: false });
        assert.equal(r.mode, 'DRY-RUN');
        assert.equal(r.salesmen, 2);
        assert.equal(r.routes_created, 2);
        assert.equal(r.lines_created, 3); // KH 100,200 (saleman 7) + 300 (saleman 9)
        assert.equal(db._st.routes.length, 0); // không ghi
    });
    it('APPLY: tạo route+assignment+line; line gộp weekdays đúng', async () => {
        const db = makeDb();
        const r = await seedRtFromFlat(db, rows, { apply: true });
        assert.equal(r.routes_created, 2);
        assert.equal(r.assignments_created, 2);
        assert.equal(r.lines_created, 3);
        const l100 = db._st.lines.find((l) => l.customer === 100);
        assert.deepEqual(l100.weekdays, [2, 4]); // gộp T2+T4
        assert.equal(db._st.routes.find((x) => x.code === 'SM-7').name, 'Tuyến CVKD 7');
    });
    it('IDEMPOTENT: chạy lại APPLY → không tạo mới, chỉ update line', async () => {
        const db = makeDb();
        await seedRtFromFlat(db, rows, { apply: true });
        const r2 = await seedRtFromFlat(db, rows, { apply: true });
        assert.equal(r2.routes_created, 0);
        assert.equal(r2.assignments_created, 0);
        assert.equal(r2.lines_created, 0);
        assert.equal(r2.lines_updated, 3);
        assert.equal(db._st.routes.length, 2); // vẫn 2 tuyến, không nhân bản
        assert.equal(db._st.lines.length, 3);
    });
});

describe('B4 · migrate-bt-to-rt', () => {
    const btRows = [
        { saleman_id: 7, customer_id: 100, day_of_week: 2, sequence: 1 },
        { saleman_id: 7, customer_id: 100, day_of_week: 4, sequence: 1 },
        { saleman_id: 7, customer_id: 200, day_of_week: 2, sequence: 2 },
    ];
    it('di trú bt_saleman_route → rt.*; đối soát số line = cặp (saleman,KH) duy nhất', async () => {
        const db = makeDb({ btRows });
        const r = await migrate(db, { apply: true, onlyOrphan: false });
        assert.equal(r.distinct_pairs, 2); // (7,100) + (7,200)
        assert.equal(r.lines_created, 2);
        assert.deepEqual(r.discrepancies, []); // khớp
    });
    it('--only-orphan: bỏ saleman đã có rt_route_assignment', async () => {
        const db = makeDb({ btRows });
        db._st.assigns.push({ id: 999, route: 1, saleman: 7 }); // 7 đã có phân công rt.*
        const rows = await loadLegacyRows(db, { onlyOrphan: true });
        assert.equal(rows.length, 0); // 7 bị loại → rỗng
    });
});
