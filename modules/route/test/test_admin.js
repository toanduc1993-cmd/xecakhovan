const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { COLUMNS, routeLineToRow, parseWeekdaysCell, rowToRouteLine } = require('../lib/excel');
const RtRoute = require('../models/rt.route');
const RtAssignment = require('../models/rt.route.assignment');

const logger = { info() {}, debug() {}, warn() {}, error() {} };
function baseDb(models = {}, logSink) {
    return {
        pool: {}, app: { logger, getContext: () => ({}) },
        log: async (...args) => { if (logSink) logSink.push(args); },
        publish: () => {},
        getModel: (n) => { if (!models[n]) throw new Error('no ' + n); const mm = models[n]; if (!mm.columns) mm.columns = []; if (!mm.tableName) mm.tableName = n.replace(/\./g, '_'); return mm; },
    };
}

describe('E-BE-5 · lib/excel', () => {
    it('COLUMNS đủ 6 cột (có Mã tuyến đầu tiên)', () => {
        assert.deepEqual(COLUMNS.map((c) => c.key), ['route_code', 'customer_code', 'customer_name', 'freq', 'weekdays', 'sequence']);
    });
    it('routeLineToRow ghép code/name + mã tuyến + weekdays nối chuỗi', () => {
        const row = routeLineToRow({ freq: 'F4', weekdays: [2, 4], sequence: 1 }, { code: 'KH1', name: 'A' }, 'TUYEN01');
        assert.equal(row.route_code, 'TUYEN01');
        assert.equal(row.customer_code, 'KH1');
        assert.equal(row.weekdays, '2,4');
    });
    it('parseWeekdaysCell chấp nhận dấu phân tách hỗn hợp', () => {
        assert.deepEqual(parseWeekdaysCell('2, 4 ;4'), [2, 4]);
        assert.deepEqual(parseWeekdaysCell(''), []);
    });
    it('rowToRouteLine map + validate freq', () => {
        const line = rowToRouteLine({ freq: 'F2', weekdays: '2,4', sequence: '3' }, 115, 12);
        assert.deepEqual(line, { route: 12, customer: 115, freq: 'F2', weekdays: [2, 4], sequence: 3, active: true });
        assert.throws(() => rowToRouteLine({ freq: 'F3' }, 1, 1), /không hợp lệ/);
    });
});

describe('E-BE-5 · rt.route.copy', () => {
    it('nhân bản tuyến + toàn bộ điểm bán', async () => {
        const written = [];
        const lineModel = { search: async () => [{ customer: 115, freq: 'F4', weekdays: [2], sequence: 1, active: true }, { customer: 116, freq: 'F2', weekdays: [4], sequence: 2, active: true }], write: async (a) => { written.push(a); return a; } };
        const db = baseDb({ 'rt.route.line': lineModel });
        const m = new RtRoute(db);
        m.context = { user: { id: 7 } };
        m.findById = async () => ({ id: 12, code: 'T-OLD', name: 'Cũ', area: 'HN' });
        m.write = async (a) => Object.assign({ id: 99 }, a);
        const r = await m.copy({ id: 12, code: 'T-NEW' });
        assert.equal(r.id, 99);
        assert.equal(r.lines, 2);
        assert.equal(written.length, 2);
        assert.equal(written[0].route, 99);
        assert.equal(written[0].customer, 115);
    });
    it('thiếu mã mới → lỗi', async () => {
        const m = new RtRoute(baseDb());
        await assert.rejects(() => m.copy({ id: 12 }), /Thiếu mã/);
    });
});

describe('#5 · rt.route.write khóa mã + chống trùng', () => {
    it('tạo mới trùng code → lỗi thân thiện', async () => {
        const m = new RtRoute(baseDb());
        m.first = async () => ({ id: 1, code: 'T01' }); // đã tồn tại
        await assert.rejects(() => m.write({ code: 'T01', name: 'X' }), /Mã tuyến "T01" đã tồn tại/);
    });
    it('tạo mới không trùng → ghi (trim code)', async () => {
        const writes = [];
        const m = new RtRoute(baseDb());
        m.first = async () => null;
        m._write = async (a) => { writes.push(a); return Object.assign({ id: 9 }, a); };
        const r = await m.write({ code: '  T02 ', name: 'Tuyến 2' });
        assert.equal(r.id, 9);
        assert.equal(writes[0].code, 'T02');
    });
    it('tạo mới thiếu code → lỗi', async () => {
        const m = new RtRoute(baseDb());
        await assert.rejects(() => m.write({ name: 'X' }), /Thiếu mã tuyến/);
    });
    it('update → bỏ qua code (không cho đổi mã), không kiểm trùng', async () => {
        const writes = [];
        const m = new RtRoute(baseDb());
        m.first = async () => { throw new Error('không được gọi kiểm trùng khi update'); };
        m._write = async (a) => { writes.push(a); return Object.assign({ id: a.id }, a); };
        await m.write({ id: 5, code: 'DOI_MA', name: 'Tên mới', active: false });
        assert.ok(!('code' in writes[0]), 'code phải bị loại khỏi payload update');
        assert.equal(writes[0].name, 'Tên mới');
        assert.equal(writes[0].id, 5);
    });
});

describe('#1/#2/#4 · rt.route.list enriched', () => {
    it('rows có saleman_names (dedup) + point_count + active', async () => {
        const routes = [
            { id: 1, code: 'T01', name: 'Tuyến 1', area: 'HN', active: true },
            { id: 2, code: 'T02', name: 'Tuyến 2', area: 'HCM', active: false },
        ];
        const m = new RtRoute(baseDb({
            'rt.route.assignment': { search: async () => [
                { route: 1, saleman_name: 'An' }, { route: 1, saleman_name: 'An' }, { route: 1, saleman_name: 'Bình' },
            ] },
            'rt.route.line': { search: async () => [{ route: 1 }, { route: 1 }, { route: 1 }] },
        }));
        m.context = { user: { id: 7 } };
        m.search = async () => routes;
        m.count = async () => 2;
        const res = await m.list({ limit: 50, offset: 0 });
        assert.equal(res.total, 2);
        assert.equal(res.rows[0].saleman_names, 'An, Bình'); // dedup tên
        assert.equal(res.rows[0].point_count, 3);
        assert.equal(res.rows[0].active, true);
        assert.equal(res.rows[1].saleman_names, '—');        // không có NV → '—'
        assert.equal(res.rows[1].point_count, 0);
        assert.equal(res.rows[1].active, false);
    });
    it('không có tuyến → rows [] total 0', async () => {
        const m = new RtRoute(baseDb());
        m.search = async () => [];
        m.count = async () => 0;
        const res = await m.list({});
        assert.deepEqual(res.rows, []);
        assert.equal(res.total, 0);
    });
});

describe('E-BE-5 · rt.route.assignment audit (sys_log)', () => {
    it('write mới → log "Gán nhân sự tuyến"', async () => {
        const logs = [];
        const m = new RtAssignment(baseDb({}, logs));
        m.context = { user: { id: 7, username: 'admin' } };
        m._write = async (a) => Object.assign({ id: 5 }, a);
        await m.write({ route: 12, saleman: 7, shift: 'A' });
        assert.equal(logs.length, 1);
        assert.equal(logs[0][0], 'admin');
        assert.match(logs[0][1], /Gán nhân sự/);
        assert.equal(logs[0][2], 'route.assignment');
    });
    it('remove → log "Gỡ phân công" (super.remove chạy thật, pool/publish stub)', async () => {
        const logs = [];
        const m = new RtAssignment(baseDb({}, logs));
        m.context = { user: { id: 7, username: 'admin' } };
        m.pool = { query: async () => ({ rowCount: 1 }) };
        m.search = async () => [{ id: 5, route: 12, saleman: 7 }];
        await m.remove([['id', '=', 5]]);
        const mine = logs.filter((l) => /Gỡ phân công/.test(l[1]));
        assert.equal(mine.length, 1, 'phải có 1 log Gỡ phân công');
        assert.equal(mine[0][2], 'route.assignment');
    });
});
