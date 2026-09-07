const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

// Fake db đủ để instantiate Model (không kết nối DB). getModel ném lỗi → relationship
// được base.js bỏ qua an toàn (try/catch continue), vẫn giữ tableName/columns.
const logger = { info() {}, debug() {}, warn() {}, error() {} };
function fakeDb() {
    return { pool: {}, app: { logger, getContext: () => ({}) }, getModel: () => { throw new Error('no model in unit test'); } };
}

const SPEC = {
    'rt.route': { table: 'rt_route', cols: ['code', 'name', 'area', 'active'], unique: ['code'] },
    'rt.route.line': { table: 'rt_route_line', cols: ['route', 'customer', 'freq', 'weekdays', 'sequence'], unique: [] },
    'rt.route.assignment': { table: 'rt_route_assignment', cols: ['route', 'saleman', 'shift', 'from_date', 'to_date'], unique: [] },
    'rt.visit': { table: 'rt_visit', cols: ['client_uuid', 'saleman', 'customer', 'route_line', 'status', 'is_offroute', 'checkin_distance_m', 'duration_minutes'], unique: ['client_uuid'] },
    'rt.visit.step': { table: 'rt_visit_step', cols: ['visit', 'step', 'payload', 'photos'], unique: [] },
    'rt.attendance': { table: 'rt_attendance', cols: ['client_uuid', 'saleman', 'type', 'check_in_at', 'check_out_at', 'worked_minutes', 'leave_type', 'status'], unique: ['client_uuid'] },
    'rt.track': { table: 'rt_track', cols: ['saleman', 'lat', 'lng', 'at', 'acc', 'speed'], unique: [] },
    'rt.offroute': { table: 'rt_offroute', cols: ['client_uuid', 'saleman', 'customer', 'reason', 'status', 'order_allowed', 'approver'], unique: ['client_uuid'] },
    'rt.customer.draft': { table: 'rt_customer_draft', cols: ['client_uuid', 'saleman', 'name', 'address_text', 'license_data', 'status', 'created_customer'], unique: ['client_uuid'] },
    'rt.customer.ext': { table: 'rt_customer_ext', cols: ['customer', 'customer_type', 'status', 'delivery_address', 'area', 'contact_name', 'contact_title'], unique: ['customer'] },
    'rt.survey': { table: 'rt_survey', cols: ['name', 'active', 'fields'], unique: [] },
    'rt.survey.answer': { table: 'rt_survey_answer', cols: ['client_uuid', 'survey', 'saleman', 'visit', 'answers', 'market_stock', 'competitor', 'status'], unique: ['client_uuid'] },
    'rt.alert': { table: 'rt_alert', cols: ['saleman', 'type', 'info', 'at', 'resolved'], unique: [] },
};

describe('E-BE-2 · cấu trúc model rt.*', () => {
    for (const [name, spec] of Object.entries(SPEC)) {
        it(`${name} → bảng ${spec.table}, đủ cột & timestamps`, () => {
            const M = require(`../models/${name}`);
            const m = new M(fakeDb());
            assert.equal(m.tableName, spec.table);
            assert.deepEqual(m.primaryKeys, ['id']);
            for (const c of spec.cols) assert.ok(m.columns.includes(c), `${name} thiếu cột ${c}`);
            assert.ok(m.columns.includes('created_at') && m.columns.includes('updated_at'), `${name} thiếu timestamps`);
            for (const u of spec.unique) assert.equal(m.fields[u].unique, true, `${name}.${u} phải unique`);
        });
    }

    it('module route khai báo đủ 22 model (16 bảng + tombstone/mobile/report/shift/timesheet/dashboard)', () => {
        const root = require('../');
        assert.equal(root.models.length, 22);
        assert.ok(root.models.includes('rt.vnpost.stock') && root.models.includes('rt.vnpost.stock.sync.log')); // C3
        assert.ok(root.models.includes('rt.customer.ext'));
        assert.ok(root.models.includes('rt.customer.saleman')); // C1
        assert.ok(root.models.includes('rt.mobile'));
        assert.ok(root.models.includes('rt.tombstone'));
        assert.ok(root.models.includes('rt.report'));
        assert.ok(root.models.includes('rt.shift'));
        assert.ok(root.models.includes('rt.timesheet'));
        assert.ok(root.models.includes('rt.dashboard'));
    });
});

describe('E-BE-2 · rt.route.line.write — validate nghiệp vụ', () => {
    function makeLine(existing) {
        const M = require('../models/rt.route.line');
        const m = new M(fakeDb());
        m.search = async () => existing;       // giả lập dòng hiện có của tuyến
        m._write = async (args) => args;        // chặn ghi DB, trả lại args đã chuẩn hoá
        return m;
    }

    it('chặn trùng customer trong cùng tuyến', async () => {
        const m = makeLine([{ id: 1, customer: 115 }]);
        await assert.rejects(() => m.write({ route: 12, customer: 115 }), /đã tồn tại/);
    });

    it('cho phép customer mới + chuẩn hoá weekdays', async () => {
        const m = makeLine([{ id: 1, customer: 115 }]);
        const out = await m.write({ route: 12, customer: 116, freq: 'F4', weekdays: [4, 2, 2] });
        assert.deepEqual(out.weekdays, [2, 4]);
    });

    it('từ chối freq không hợp lệ', async () => {
        const m = makeLine([]);
        await assert.rejects(() => m.write({ route: 12, customer: 116, freq: 'F3' }), /không hợp lệ/);
    });
});
