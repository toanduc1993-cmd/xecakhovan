const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const RtAssignment = require('../models/rt.route.assignment');

/** 75A Việc 2 — gỡ phân công → tombstone KH khi sale không còn nguồn nào khác. */
const logger = { info() {}, debug() {}, warn() {}, error() {} };
const dom = (d, field, op) => ((d || []).filter(Array.isArray).find((x) => x[0] === field && (!op || x[1] === op)) || [])[2];
const day = (off) => new Date(Date.now() + off * 86400 * 1000).toISOString().slice(0, 10);

function makeDb(fx) {
    fx.tombs = [];
    const models = {
        'res.setting': { search: async () => [], readStr: async () => null },
        'rt.route.assignment': { search: async (d) => (fx.assignments || []).filter((a) => dom(d, 'saleman', '=') == null || (a.saleman == null ? 7 : a.saleman) === dom(d, 'saleman', '=')) },
        'rt.route': { search: async (d) => { const ids = dom(d, 'id', 'IN'); const since = dom(d, 'updated_at', '>'); return (fx.routes || []).filter((r) => (!ids || ids.includes(r.id)) && (!since || r.updated_at > since)); } },
        user: { search: async () => [] },
        'rt.route.line': { search: async (d) => { const ids = dom(d, 'route', 'IN'); const since = dom(d, 'updated_at', '>'); return (fx.lines || []).filter((l) => (!ids || ids.includes(l.route)) && (dom(d, 'active', '=') !== true || l.active !== false) && (!since || (l.updated_at || '') > since)); } },
        'wh.customer': { search: async (d) => { const ids = dom(d, 'id', 'IN'); const cb = dom(d, 'created_by_saleman', '='); return (fx.customers || []).filter((c) => (!ids || ids.includes(c.id)) && (cb == null || c.created_by_saleman === cb)); } },
        'rt.customer.saleman': { search: async (d) => (fx.manual || []).filter((r) => r.saleman === dom(d, 'saleman', '=')) },
        product: { search: async () => [] }, 'product.units': { search: async () => [] }, 'rt.survey': { search: async () => [] },
        'rt.tombstone': { search: async () => [], write: async (a) => { fx.tombs.push(a); return a; } },
        'rt.offroute': { search: async () => [] }, 'rt.customer.draft': { search: async () => [] },
    };
    if (fx.broken) models[fx.broken] = { search: async () => { throw new Error('DB down ' + fx.broken); }, first: async () => { throw new Error('DB down'); } };
    return { pool: {}, app: { logger, getContext: () => ({}) }, getModel: (n) => { if (!models[n]) throw new Error('no model ' + n); const mm = models[n]; if (!mm.columns) mm.columns = []; if (!mm.tableName) mm.tableName = n.replace(/\./g, '_'); return mm; } };
}

const ROUTES = [{ id: 12, code: 'T12', name: 'A', active: true, updated_at: '2026-05-01T00:00:00Z' }, { id: 13, code: 'T13', name: 'B', active: true, updated_at: '2026-05-01T00:00:00Z' }, { id: 14, code: 'T14', name: 'C', active: true, updated_at: '2026-05-01T00:00:00Z' }];
const CUSTS = [{ id: 115 }, { id: 116 }, { id: 117 }, { id: 118 }, { id: 119, created_by_saleman: 7 }, { id: 120 }];

describe('75A · rt.route.assignment.remove → tombstone KH hết nguồn', () => {
    function makeAssign(fx, removedRows) {
        const db = makeDb(fx);
        db.log = async () => {};
        const m = new RtAssignment(db);
        m.context = { user: { id: 1, username: 'asm' } };
        m.search = async () => removedRows;
        const proto = Object.getPrototypeOf(RtAssignment.prototype);
        m._superRemove = proto.remove;
        proto.remove = async () => ({ rowCount: removedRows.length }); // chặn DB; assignments còn lại = fx.assignments
        m._restore = () => { proto.remove = m._superRemove; };
        return m;
    }
    it('gỡ tuyến 12 của sale 7: KH 115 chỉ có ở tuyến 12 → tombstone; 120 gán tay / 119 tự tạo / KH tuyến khác còn hiệu lực hoặc sắp tới → không', async () => {
        const fx = {
            assignments: [{ route: 13, saleman: 7, from_date: null, to_date: null }, { route: 14, saleman: 7, from_date: day(1), to_date: null }], // sau khi gỡ 12
            routes: ROUTES, customers: CUSTS, manual: [{ saleman: 7, customer: 120 }],
            lines: [
                { id: 1, route: 12, customer: 115, active: true }, { id: 2, route: 12, customer: 116, active: true },
                { id: 3, route: 12, customer: 117, active: true }, { id: 4, route: 12, customer: 119, active: true },
                { id: 5, route: 12, customer: 120, active: true }, { id: 6, route: 12, customer: 118, active: false },
                { id: 7, route: 13, customer: 116, active: true }, { id: 8, route: 14, customer: 117, active: true },
            ],
        };
        const m = makeAssign(fx, [{ id: 50, route: 12, saleman: 7 }]);
        try {
            await m.remove([['id', '=', 50]]);
        } finally { m._restore(); }
        assert.deepEqual(fx.tombs.map((t) => [t.model, t.ref_id, t.saleman]), [['wh.customer', 115, 7]]);
        assert.ok(fx.tombs[0].at instanceof Date);
    });
    it('gỡ 2 phân công 2 sale cùng lúc → tombstone theo từng sale; tuyến hết hạn không tính là nguồn; lỗi DB → bỏ qua, remove vẫn xong', async () => {
        const fx = {
            assignments: [{ route: 13, saleman: 8, from_date: null, to_date: day(-1) }], // sale 8 còn tuyến 13 nhưng ĐÃ HẾT HẠN
            routes: ROUTES, customers: CUSTS, manual: [],
            lines: [{ id: 1, route: 12, customer: 115, active: true }, { id: 2, route: 13, customer: 116, active: true }],
        };
        const m = makeAssign(fx, [{ id: 50, route: 12, saleman: 7 }, { id: 51, route: 12, saleman: 8 }, { id: 52, route: 13, saleman: 8 }]);
        try { await m.remove([['route', '=', 12]]); } finally { m._restore(); }
        assert.deepEqual(fx.tombs.map((t) => [t.ref_id, t.saleman]).sort(), [[115, 7], [115, 8], [116, 8]]);
        const fx2 = { assignments: [], routes: ROUTES, customers: CUSTS, lines: fx.lines, broken: 'rt.route.line' };
        const m2 = makeAssign(fx2, [{ id: 50, route: 12, saleman: 7 }]);
        try { assert.deepEqual(await m2.remove([['id', '=', 50]]), { rowCount: 1 }); } finally { m2._restore(); }
        assert.deepEqual(fx2.tombs, []);
    });
});
