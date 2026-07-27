const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const RtRoute = require('../models/rt.route');
const RtRouteLine = require('../models/rt.route.line');
const {
    ROUTE_HEADER_MAP, ROUTE_REQUIRED_HEADERS, ROUTE_COLUMNS, ROUTE_NOTES,
    mapRouteRecord, parseBoolCell, parseActiveCell, parseStartDateCell,
} = require('../lib/route_import');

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

/* ===================== PHẦN B · lib/route_import (mapper thuần) ===================== */
describe('Import tuyến · lib/route_import', () => {
    it('ROUTE_REQUIRED_HEADERS = Mã tuyến + Tên tuyến; COLUMNS khớp HEADER_MAP', () => {
        assert.deepEqual(ROUTE_REQUIRED_HEADERS, ['Mã tuyến', 'Tên tuyến']);
        for (const c of ROUTE_COLUMNS) assert.ok(ROUTE_HEADER_MAP[c.label], `label "${c.label}" phải có trong HEADER_MAP`);
        assert.ok(ROUTE_NOTES.length > 3, 'phải có dòng hướng dẫn');
    });
    it('map đủ trường + chuẩn hoá weekdays/bool/date', () => {
        const rec = mapRouteRecord({
            'Mã tuyến': ' T01 ', 'Tên tuyến': 'Tuyến 1', 'Vùng/Nhóm': 'Miền Bắc', 'Địa bàn': 'Cầu Giấy',
            'Nhân viên phụ trách': 'sale01', 'Ngày đi tuyến': '2,4,6', 'Ngày bắt đầu': '2026-07-01',
            'Không giới hạn': '', 'Trạng thái': '',
        });
        assert.equal(rec.code, 'T01');
        assert.equal(rec.name, 'Tuyến 1');
        assert.equal(rec.region, 'Miền Bắc');
        assert.equal(rec.area, 'Cầu Giấy');
        assert.equal(rec.saleman, 'sale01');
        assert.deepEqual(rec.visit_weekdays, [2, 4, 6]);
        assert.equal(rec.start_date, '2026-07-01');
        assert.equal(rec.unlimited, false);
        assert.equal(rec.active, true);
    });
    it('weekdays rỗng/0 → [] (không giới hạn ngày); unlimited "x" → true; Trạng thái "Khóa" → false', () => {
        assert.deepEqual(mapRouteRecord({ 'Mã tuyến': 'A', 'Tên tuyến': 'a', 'Ngày đi tuyến': '0' }).visit_weekdays, []);
        assert.deepEqual(mapRouteRecord({ 'Mã tuyến': 'A', 'Tên tuyến': 'a', 'Ngày đi tuyến': '' }).visit_weekdays, []);
        assert.equal(mapRouteRecord({ 'Mã tuyến': 'A', 'Tên tuyến': 'a', 'Không giới hạn': 'x' }).unlimited, true);
        assert.equal(mapRouteRecord({ 'Mã tuyến': 'A', 'Tên tuyến': 'a', 'Trạng thái': 'Khóa' }).active, false);
    });
    it('dòng rỗng / dòng hướng dẫn ở cuối mẫu → null (bỏ qua)', () => {
        assert.equal(mapRouteRecord({ 'Mã tuyến': '', 'Tên tuyến': '' }), null);
        assert.equal(mapRouteRecord({ 'Mã tuyến': 'HƯỚNG DẪN ĐIỀN (xoá phần này):' }), null);
        assert.equal(mapRouteRecord({ 'Mã tuyến': '• Mã tuyến: bắt buộc' }), null);
    });
    it('ngày bắt đầu sai định dạng → rec.errors có lỗi rõ', () => {
        const rec = mapRouteRecord({ 'Mã tuyến': 'A', 'Tên tuyến': 'a', 'Ngày bắt đầu': 'abc' });
        assert.ok(rec.errors && rec.errors.length === 1 && /Ngày bắt đầu/.test(rec.errors[0]));
    });
    it('ngày DD/MM/YYYY + Date object đều parse được', () => {
        assert.equal(parseStartDateCell('01/07/2026').value, '2026-07-01');
        assert.equal(parseStartDateCell(new Date(2026, 6, 1)).value, '2026-07-01');
        assert.equal(parseStartDateCell('').value, null);
        assert.ok(parseStartDateCell('xyz').error);
    });
    it('parseBoolCell / parseActiveCell các biến thể tiếng Việt', () => {
        for (const v of ['1', 'x', 'X', 'có', 'Co', 'true', 'yes']) assert.equal(parseBoolCell(v), true, v);
        for (const v of ['', '0', 'không', 'no']) assert.equal(parseBoolCell(v), false, v);
        for (const v of ['', 'Hoạt động', 'active']) assert.equal(parseActiveCell(v), true, v);
        for (const v of ['Khóa', 'khoá', 'Ngừng', '0', 'inactive']) assert.equal(parseActiveCell(v), false, v);
    });
});

/* ===================== PHẦN B · rt.route.import_routes (DB-aware) ===================== */
describe('Import tuyến · rt.route.import_routes', () => {
    function makeImport(fx) {
        fx = fx || {};
        const routeWrites = [];
        const assignWrites = [];
        const db = baseDb({
            'rt.route.assignment': { write: async (a) => { assignWrites.push(a); return { id: 900, ...a }; } },
            'user': {
                first: async (dom) => (fx.users || []).find((u) => u.username === dom[0][2]) || null,
                search: async (dom) => (fx.users || []).filter((u) => u.name === dom[0][2]),
            },
        });
        const m = new RtRoute(db);
        m.context = { user: { id: 11, username: 'admin' } };
        m.first = async (dom) => (fx.existingCodes || []).includes(dom[0][2]) ? { id: 1, code: dom[0][2] } : null;
        m.write = async (a) => { routeWrites.push(a); if (fx.failCodes && fx.failCodes.includes(a.code)) throw new Error('DB lỗi giả lập'); return { id: 100 + routeWrites.length, ...a }; };
        return { m, routeWrites, assignWrites };
    }

    it('dry-run: KHÔNG ghi gì, preview create/skip/error + summary đúng', async () => {
        const { m, routeWrites, assignWrites } = makeImport({ existingCodes: ['T-EXIST'] });
        const rows = [
            { row: 2, code: 'T01', name: 'Tuyến 1', saleman: '', visit_weekdays: [], unlimited: false, active: true },
            { row: 3, code: 'T-EXIST', name: 'Đã có', saleman: '', visit_weekdays: [], unlimited: false, active: true },
            { row: 4, code: 'T02', name: '', saleman: '', visit_weekdays: [], unlimited: false, active: true },
        ];
        const r = await m.import_routes({ rows, dryRun: true });
        assert.equal(routeWrites.length, 0, 'dry-run không được ghi tuyến');
        assert.equal(assignWrites.length, 0, 'dry-run không được gán NV');
        assert.deepEqual(r.summary, { create: 1, skip: 1, error: 1, no_saleman: 0 });
        assert.equal(r.preview.length, 3);
        assert.equal(r.preview.find((p) => p.code === 'T01').status, 'create');
        assert.equal(r.preview.find((p) => p.code === 'T-EXIST').status, 'skip');
        const err = r.preview.find((p) => p.code === 'T02');
        assert.equal(err.status, 'error');
        assert.match(err.message, /Thiếu tên tuyến/);
    });

    it('trùng mã trong CÙNG file → dòng sau skip', async () => {
        const { m } = makeImport({});
        const rows = [
            { row: 2, code: 'T01', name: 'A', saleman: '', visit_weekdays: [], unlimited: false, active: true },
            { row: 3, code: 'T01', name: 'B', saleman: '', visit_weekdays: [], unlimited: false, active: true },
        ];
        const r = await m.import_routes({ rows, dryRun: true });
        assert.equal(r.summary.create, 1);
        assert.equal(r.summary.skip, 1);
        assert.match(r.preview[1].message, /Trùng mã/);
    });

    it('NV theo username → tạo tuyến + tạo assignment; NV không thấy → vẫn tạo, KHÔNG gán, có cảnh báo', async () => {
        const { m, routeWrites, assignWrites } = makeImport({ users: [{ id: 7, username: 'sale01', name: 'CVKD Bình' }] });
        const rows = [
            { row: 2, code: 'T01', name: 'A', saleman: 'sale01', visit_weekdays: [2, 4], unlimited: false, active: true },
            { row: 3, code: 'T02', name: 'B', saleman: 'ghost', visit_weekdays: [], unlimited: false, active: true },
        ];
        const r = await m.import_routes({ rows, dryRun: false });
        assert.equal(r.created, 2);
        assert.equal(routeWrites.length, 2);
        assert.equal(assignWrites.length, 1);
        assert.equal(assignWrites[0].saleman, 7);
        assert.equal(assignWrites[0].route, 101);
        assert.equal(r.warnings.length, 1);
        assert.match(r.warnings[0].message, /ghost/);
    });

    it('NV theo TÊN (duy nhất) cũng resolve được', async () => {
        const { m, assignWrites } = makeImport({ users: [{ id: 7, username: 'sale01', name: 'CVKD Bình' }] });
        await m.import_routes({ rows: [{ row: 2, code: 'T01', name: 'A', saleman: 'CVKD Bình', visit_weekdays: [], unlimited: false, active: true }], dryRun: false });
        assert.equal(assignWrites.length, 1);
        assert.equal(assignWrites[0].saleman, 7);
    });

    it('dòng lỗi (mapper errors / write ném) KHÔNG chặn các dòng hợp lệ', async () => {
        const { m, routeWrites } = makeImport({ failCodes: ['T-BAD'] });
        const rows = [
            { row: 2, code: 'T-BAD', name: 'Hỏng', saleman: '', visit_weekdays: [], unlimited: false, active: true },
            { row: 3, code: 'T-OK', name: 'Tốt', saleman: '', visit_weekdays: [], unlimited: false, active: true },
            { row: 4, code: 'T-DATE', name: 'Ngày sai', saleman: '', visit_weekdays: [], unlimited: false, active: true, errors: ['Ngày bắt đầu "abc" không hợp lệ'] },
        ];
        const r = await m.import_routes({ rows, dryRun: false });
        assert.equal(r.created, 1);
        assert.equal(routeWrites.filter((w) => w.code === 'T-OK').length, 1);
        assert.equal(r.errors.length, 2);
        assert.ok(r.errors.every((e) => e.row && e.message));
    });

    it('payload write đủ trường cấp tuyến (region/area/unlimited/visit_weekdays/start_date/active)', async () => {
        const { m, routeWrites } = makeImport({});
        await m.import_routes({
            rows: [{ row: 2, code: 'T01', name: 'A', region: 'MB', area: 'CG', saleman: '', visit_weekdays: [2, 4], start_date: '2026-07-01', unlimited: false, active: false }],
            dryRun: false,
        });
        const w = routeWrites[0];
        assert.equal(w.region, 'MB');
        assert.equal(w.area, 'CG');
        assert.deepEqual(w.visit_weekdays, [2, 4]);
        assert.equal(w.start_date, '2026-07-01');
        assert.equal(w.unlimited, false);
        assert.equal(w.active, false);
    });
});
