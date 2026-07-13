const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const RtRoute = require('../models/rt.route');
const RtRouteLine = require('../models/rt.route.line');

const logger = { info() {}, debug() {}, warn() {}, error() {} };
function baseDb(models = {}, logSink) {
    return {
        pool: { query: async () => ({ rowCount: 1 }) },
        app: { logger, getContext: () => ({}) },
        log: async (...args) => { if (logSink) logSink.push(args); },
        publish: () => {},
        getModel: (n) => { if (!models[n]) throw new Error('no ' + n); const mm = models[n]; if (!mm.columns) mm.columns = []; if (!mm.tableName) mm.tableName = n.replace(/\./g, '_'); return mm; },
    };
}

/* ===================== PHẦN A · rt.route.remove (xóa cứng + tombstone) ===================== */
describe('Xóa tuyến · rt.route.remove', () => {
    function makeRoute(fx) {
        fx = fx || {};
        const tombWrites = [];
        const assignRemoves = [];
        const deletedSql = [];
        // rt.route.line THẬT — để remove() của nó ghi tombstone thật (không dựa CASCADE).
        const lineDb = baseDb({ 'rt.tombstone': { write: async (a) => { tombWrites.push(a); return a; } } });
        lineDb.pool = { query: async (sql) => { deletedSql.push(sql.text || sql); return { rowCount: (fx.lines || []).length }; } };
        const Line = new RtRouteLine(lineDb);
        Line.search = async () => fx.lines || [];
        Line.syncBtRoute = async () => 0;

        const logs = [];
        const db = baseDb({
            'rt.route.line': Line,
            'rt.route.assignment': { remove: async (d) => { assignRemoves.push(d); return { rowCount: fx.assignments || 0 }; }, count: async () => fx.assignments || 0 },
            'rt.visit': { count: async (dom) => (JSON.stringify(dom).includes('status') ? (fx.openVisits || 0) : (fx.visits || 0)) },
        }, logs);
        db.pool = { query: async (sql) => { deletedSql.push(sql.text || sql); return { rowCount: (fx.routes || []).length }; } };
        const m = new RtRoute(db);
        m.context = { user: { id: 11, username: 'admin' } };
        m.search = async () => fx.routes || [];
        return { m, tombWrites, assignRemoves, deletedSql, logs };
    }

    it('tuyến có 3 điểm bán → 3 tombstone rt.route.line được ghi (KHÔNG dựa CASCADE) + xóa assignment + sys_log', async () => {
        const fx = {
            routes: [{ id: 12, code: 'T01', name: 'Tuyến 1' }],
            lines: [{ id: 501, route: 12 }, { id: 502, route: 12 }, { id: 503, route: 12 }],
            assignments: 2,
        };
        const { m, tombWrites, assignRemoves, deletedSql, logs } = makeRoute(fx);
        const result = await m.remove([['id', 'IN', [12]]]);
        assert.equal(result.rowCount, 1);
        // tombstone: đúng 3 bản ghi, đúng model + route
        assert.equal(tombWrites.length, 3);
        assert.deepEqual(tombWrites.map((t) => t.ref_id).sort(), [501, 502, 503]);
        for (const t of tombWrites) { assert.equal(t.model, 'rt.route.line'); assert.equal(t.route, 12); }
        // assignment gỡ QUA MODEL (để model đó ghi sys_log)
        assert.equal(assignRemoves.length, 1);
        assert.deepEqual(assignRemoves[0], [['route', 'IN', [12]]]);
        // line xóa TRƯỚC route (DELETE rt_route_line trước DELETE rt_route)
        const lineIdx = deletedSql.findIndex((s) => String(s).includes('rt_route_line'));
        const routeIdx = deletedSql.findIndex((s) => String(s).includes('FROM rt_route ') || /FROM rt_route\b(?!_)/.test(String(s)));
        assert.ok(lineIdx >= 0 && routeIdx > lineIdx, `line phải xóa trước route (${lineIdx} < ${routeIdx})`);
        // sys_log xóa tuyến: ai + tuyến nào + số điểm bán bị gỡ
        const del = logs.find((l) => l[1] === 'Xóa tuyến');
        assert.ok(del, 'phải có sys_log "Xóa tuyến"');
        assert.equal(del[0], 'admin');
        assert.equal(del[3].points_removed, 3);
        assert.equal(del[3].code, 'T01');
    });

    it('tuyến có viếng thăm đang mở → CHẶN xóa, không ghi tombstone, không xóa gì', async () => {
        const fx = {
            routes: [{ id: 12, code: 'T01', name: 'Tuyến 1' }],
            lines: [{ id: 501, route: 12 }],
            openVisits: 2,
        };
        const { m, tombWrites, deletedSql } = makeRoute(fx);
        await assert.rejects(() => m.remove([['id', 'IN', [12]]]), /viếng thăm/);
        assert.equal(tombWrites.length, 0);
        assert.equal(deletedSql.length, 0);
    });

    it('tuyến không có điểm bán → xóa thẳng, không tombstone, vẫn sys_log', async () => {
        const fx = { routes: [{ id: 15, code: 'T02', name: 'Tuyến rỗng' }], lines: [] };
        const { m, tombWrites, logs } = makeRoute(fx);
        const result = await m.remove([['id', 'IN', [15]]]);
        assert.equal(result.rowCount, 1);
        assert.equal(tombWrites.length, 0);
        const del = logs.find((l) => l[1] === 'Xóa tuyến');
        assert.equal(del[3].points_removed, 0);
    });
});

/* ===================== PHẦN A · rt.route.delete_preview ===================== */
describe('Xóa tuyến · rt.route.delete_preview', () => {
    function makePreview(fx) {
        const db = baseDb({
            'rt.route.line': { search: async () => fx.lines || [] },
            'rt.route.assignment': { count: async () => fx.assignments || 0 },
            'rt.visit': { count: async (dom) => (JSON.stringify(dom).includes('status') ? (fx.openVisits || 0) : (fx.visits || 0)) },
        });
        const m = new RtRoute(db);
        m.context = { user: { id: 11 } };
        m.first = async () => fx.route || null;
        return m;
    }

    it('trả đúng số điểm bán / phân công / viếng thăm + has_open_visit', async () => {
        const m = makePreview({
            route: { id: 12, code: 'T01', name: 'Tuyến 1' },
            lines: [{ id: 1 }, { id: 2 }, { id: 3 }],
            assignments: 2, visits: 7, openVisits: 0,
        });
        const r = await m.delete_preview({ id: 12 });
        assert.deepEqual(r.route, { id: 12, code: 'T01', name: 'Tuyến 1' });
        assert.equal(r.point_count, 3);
        assert.equal(r.assignment_count, 2);
        assert.equal(r.visit_count, 7);
        assert.equal(r.has_open_visit, false);
    });
    it('có viếng thăm đang mở → has_open_visit=true', async () => {
        const m = makePreview({ route: { id: 12, code: 'T01', name: 'T' }, lines: [{ id: 1 }], openVisits: 1, visits: 1 });
        const r = await m.delete_preview({ id: 12 });
        assert.equal(r.has_open_visit, true);
        assert.equal(r.open_visit_count, 1);
    });
    it('tuyến không tồn tại → lỗi rõ', async () => {
        const m = makePreview({ route: null });
        await assert.rejects(() => m.delete_preview({ id: 999 }), /Không tìm thấy tuyến/);
    });
    it('thiếu id → lỗi', async () => {
        const m = makePreview({});
        await assert.rejects(() => m.delete_preview({}), /Thiếu tuyến/);
    });
});
