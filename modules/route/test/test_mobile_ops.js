const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const RtMobile = require('../models/rt.mobile');
const RtSurvey = require('../models/rt.survey');

const logger = { info() {}, debug() {}, warn() {}, error() {} };
function baseDb(models = {}) {
    return {
        pool: {},
        app: { logger, getContext: () => ({}) },
        getModel: (n) => {
            if (!models[n]) throw new Error('no model ' + n);
            const mm = models[n];
            if (!mm.columns) mm.columns = [];
            if (!mm.tableName) mm.tableName = n.replace(/\./g, '_');
            return mm;
        },
    };
}

function makeMobile(fx) {
    const db = baseDb({
        'res.setting': { search: async () => [] },
        'rt.route.assignment': { search: async () => fx.assignments || [] },
        'rt.route': { search: async () => fx.routes || [] },
        'rt.route.line': { search: async () => fx.lines || [] },
        'wh.customer': { search: async () => fx.customers || [] },
        'rt.visit': { search: async () => fx.visits || [] },
        'bt.target': { search: async () => fx.targets || [] },
        'sale.promo': { search: async () => fx.promos || [] },
        'sale.order': {
            search: async (d, o) => {
                if (o && o.fields && o.fields[0] && o.fields[0].func) return [{ total: fx.debt || 0 }];
                return fx.orders || [];
            },
        },
    });
    const m = new RtMobile(db);
    m.context = { user: { id: 7 } };
    return m;
}

describe('E-BE-4 · rt.mobile.today_route (mock db)', () => {
    it('lọc theo weekday + sắp sequence + đánh dấu visited', async () => {
        const m = makeMobile({
            assignments: [{ route: 12 }],
            lines: [
                { id: 101, route: 12, customer: 115, freq: 'F4', weekdays: [2], sequence: 1, active: true }, // Mon (lưu 2..8)
                { id: 102, route: 12, customer: 116, freq: 'F2', weekdays: [3], sequence: 2, active: true }, // Tue (lưu 2..8)
            ],
            customers: [
                { id: 115, address_raw: 'HN1', address_lat: 21.03, address_lng: 105.78 },
                { id: 116, address_raw: 'HN2', address_lat: 21.04, address_lng: 105.79 },
            ],
            visits: [{ customer: 115, status: 2, checkin_at: '2026-06-01T03:00:00Z' }],
        });
        const r = await m.today_route({ date: '2026-06-01' }); // Monday
        assert.equal(r.points.length, 1);
        assert.equal(r.points[0].customer, 115);
        assert.equal(r.points[0].visited, true);
        assert.equal(r.optimized, false);
    });

    it('cờ checkin_today/checkout_today tách bạch — đổi máy App vẫn dựng lại đúng trạng thái', async () => {
        const m = makeMobile({
            assignments: [{ route: 12 }],
            routes: [{ id: 12, unlimited: true }],
            lines: [
                { id: 101, route: 12, customer: 115, weekdays: [2], sequence: 1, active: true },
                { id: 102, route: 12, customer: 116, weekdays: [2], sequence: 2, active: true },
                { id: 103, route: 12, customer: 117, weekdays: [2], sequence: 3, active: true },
                { id: 104, route: 12, customer: 118, weekdays: [2], sequence: 4, active: true },
                { id: 105, route: 12, customer: 119, weekdays: [2], sequence: 5, active: true },
            ],
            customers: [
                { id: 115, address_lat: 21, address_lng: 105 },
                { id: 116, address_lat: 21, address_lng: 105 },
                { id: 117, address_lat: 21, address_lng: 105 },
                { id: 118, address_lat: 21, address_lng: 105 },
                { id: 119, address_lat: 21, address_lng: 105 },
            ],
            visits: [
                { customer: 115, status: 2, checkin_at: '2026-06-01T03:00:00Z' }, // đã check-out
                { customer: 116, status: 1, checkin_at: '2026-06-01T04:00:00Z' }, // check-in, CHƯA check-out
                { customer: 117, status: 9, checkin_at: '2026-06-01T05:00:00Z' }, // huỷ → không tính
                // 64F — lượt hệ thống tự đóng (quên check-out): DONE + outcome=auto_closed,
                // đã có ảnh check-in từ open (QĐ-09) → VẪN tính đã thăm (chốt 64F)
                { customer: 119, status: 2, outcome: 'auto_closed', checkin_at: '2026-06-01T06:00:00Z' },
            ],
        });
        const r = await m.today_route({ date: '2026-06-01' }); // Monday
        const byCust = {};
        for (const p of r.points) byCust[p.customer] = p;
        // Đã check-out: cả 2 cờ true; visited (contract cũ) giữ nguyên = true.
        assert.equal(byCust[115].checkin_today, true);
        assert.equal(byCust[115].checkout_today, true);
        assert.equal(byCust[115].visited, true);
        // Check-in nhưng CHƯA check-out — trước đây App suy từ phiên local nên hiển thị sai "Đã viếng".
        assert.equal(byCust[116].checkin_today, true);
        assert.equal(byCust[116].checkout_today, false);
        assert.equal(byCust[116].visited, false);
        // Huỷ → coi như chưa ghé.
        assert.equal(byCust[117].checkin_today, false);
        assert.equal(byCust[117].checkout_today, false);
        // 64F — auto_closed (DONE) vẫn tính đã thăm: checkout_today=true, visited=true.
        assert.equal(byCust[119].checkout_today, true);
        assert.equal(byCust[119].visited, true);
        // Chưa có visit nào.
        assert.equal(byCust[118].checkin_today, false);
        assert.equal(byCust[118].checkout_today, false);
    });

    it('tuyến KHÔNG GIỚI HẠN → KH hiện mọi ngày (kể cả thứ không khai)', async () => {
        const m = makeMobile({
            assignments: [{ route: 12 }],
            routes: [{ id: 12, unlimited: true }],
            lines: [
                { id: 101, route: 12, customer: 115, freq: 'F4', weekdays: [2], sequence: 1, active: true }, // Mon (lưu 2..8)
                { id: 102, route: 12, customer: 116, freq: 'F2', weekdays: [3], sequence: 2, active: true }, // Tue (lưu 2..8)
            ],
            customers: [
                { id: 115, address_raw: 'HN1', address_lat: 21.03, address_lng: 105.78 },
                { id: 116, address_raw: 'HN2', address_lat: 21.04, address_lng: 105.79 },
            ],
        });
        const r = await m.today_route({ date: '2026-06-01' }); // Monday — nhưng tuyến unlimited
        assert.equal(r.points.length, 2); // cả KH 116 (khai T3) vẫn hiện
        assert.deepEqual(r.points.map((p) => p.customer).sort(), [115, 116]);
    });

    it('không tuyến → rỗng', async () => {
        const m = makeMobile({ assignments: [] });
        const r = await m.today_route({ date: '2026-06-01' });
        assert.deepEqual(r.points, []);
    });
});

describe('E-BE-4 · rt.mobile.day_briefing (mock db)', () => {
    it('ghép KPI target + promotions + announcements', async () => {
        const m = makeMobile({
            assignments: [{ route: 12 }],
            lines: [{ id: 101, route: 12, customer: 115, weekdays: [2], sequence: 1, active: true }],
            customers: [{ id: 115, address_lat: 21, address_lng: 105 }],
            targets: [{ amount: 5000000, from_date: '2026-06-01', to_date: '2026-06-30' }],
            promos: [{ id: 9, name: 'KM hè' }],
        });
        const r = await m.day_briefing({ date: '2026-06-01' });
        assert.equal(r.kpi_target.revenue, 5000000);
        // 62A: coverage_pct hard-code 80 là code chết — đã xoá, không màn nào dùng
        assert.ok(!('coverage_pct' in r.kpi_target));
        assert.equal(r.kpi_target.visits, 1);
        assert.equal(r.promotions[0].name, 'KM hè');
        assert.deepEqual(r.announcements, []);
    });
});

describe('E-BE-4 · rt.mobile.customer_360 (mock db)', () => {
    it('ghép customer + orders + debt + notes + last_visits', async () => {
        const m = makeMobile({
            customers: [{ id: 115, name: 'Yến Linh', notes: 'VIP', address_lat: 21, address_lng: 105 }],
            orders: [{ id: 1, total_cost: 100 }],
            debt: 5000,
            visits: [{ id: 501, checkin_at: '2026-05-30T00:00:00Z' }],
        });
        const r = await m.customer_360({ customer: 115 });
        assert.equal(r.customer.name, 'Yến Linh');
        assert.equal(r.orders.length, 1);
        assert.equal(r.debt.total_receivable, 5000);
        assert.deepEqual(r.notes, [{ text: 'VIP' }]);
        assert.equal(r.last_visits.length, 1);
    });
});

describe('E-BE-4 · rt.survey.forms/submit (mock db)', () => {
    function makeSurvey(fx) {
        const answerStore = { rows: (fx.answers || []).slice() };
        const db = baseDb({
            'rt.survey.answer': {
                first: async (d) => answerStore.rows.find((a) => a.client_uuid === d[0][2]) || null,
                write: async (a) => { const rec = Object.assign({ id: 220 }, a); answerStore.rows.push(rec); return rec; },
            },
        });
        const m = new RtSurvey(db);
        m.context = { user: { id: 7 } };
        m.search = async () => fx.surveys || [];
        m._answerStore = answerStore;
        return m;
    }

    it('forms trả survey active + schema field', async () => {
        const m = makeSurvey({ surveys: [{ id: 3, name: 'Trưng bày', fields: [{ key: 'shelf', type: 'number' }], active: true }] });
        const r = await m.forms();
        assert.equal(r[0].id, 3);
        assert.equal(r[0].fields[0].key, 'shelf');
    });

    it('submit tạo answer status=0', async () => {
        const m = makeSurvey({});
        const r = await m.submit({ client_uuid: 'a1', form: 3, customer: 115, answers: { shelf: 40 } });
        assert.equal(r.status, 0);
        assert.equal(r.id, 220);
    });

    it('submit idempotent theo client_uuid', async () => {
        const m = makeSurvey({ answers: [{ id: 220, client_uuid: 'a1', status: 0 }] });
        const r = await m.submit({ client_uuid: 'a1', form: 3 });
        assert.equal(r.id, 220);
        assert.equal(m._answerStore.rows.length, 1); // không tạo mới
    });
});

/* ===================== 64B-BE.2 · bootstrap trả lượt IN_PROGRESS ===================== */
describe('64B-BE.2 · rt.mobile._open_visit + sync_bootstrap.open_visit', () => {
    function makeM({ visits = [], customer = null } = {}) {
        const captured = { domains: null };
        const db = baseDb({
            'rt.visit': {
                STATUS: { OPEN: 0, IN_PROGRESS: 1, DONE: 2, CANCELED: 9 },
                search: async (domains) => { captured.domains = domains; return visits; },
            },
            'wh.customer': { findById: async () => customer },
        });
        const m = new RtMobile(db);
        m.context = { user: { id: 7 } };
        m._captured = captured;
        return m;
    }

    it('không có lượt treo → null', async () => {
        const m = makeM({ visits: [] });
        assert.equal(await m._open_visit(), null);
    });

    it('có lượt treo → payload đủ id/client_uuid/customer/tên/opened_at/lat/lng; CHỈ lọc theo chính sale', async () => {
        const m = makeM({
            visits: [{ id: 123, client_uuid: 'u-goc', customer: 456, checkin_at: '2026-07-25T02:10:00Z', checkin_lat: 21.0, checkin_lng: 105.8 }],
            customer: { id: 456, name: 'KH Vinamilk' },
        });
        const r = await m._open_visit();
        assert.deepEqual(r, {
            id: 123, client_uuid: 'u-goc', customer: 456, customer_name: 'KH Vinamilk',
            opened_at: '2026-07-25T02:10:00Z', lat: 21.0, lng: 105.8,
        });
        // domain phải khoá theo sale đăng nhập + IN_PROGRESS (không lộ visit người khác)
        assert.deepEqual(m._captured.domains, [['saleman', '=', 7], ['status', '=', 1]]);
    });

    it('không resolve được tên KH → vẫn trả lượt, tên rỗng', async () => {
        const m = makeM({ visits: [{ id: 9, customer: 5, checkin_at: 't' }] });
        m.db.getModel('wh.customer').findById = async () => { throw new Error('down'); };
        const r = await m._open_visit();
        assert.equal(r.id, 9);
        assert.equal(r.customer_name, '');
        assert.equal(r.client_uuid, null);
    });

    it('sync_bootstrap (chưa có tuyến) vẫn kèm open_visit', async () => {
        const m = makeM({ visits: [{ id: 77, customer: 5, checkin_at: 't' }], customer: { name: 'A' } });
        m._rules = async () => ({});
        m._my_route_ids = async () => [];
        m._salable_products = async () => ({ products: [], price_source: 'fallback', price_error: null });
        const out = await m.sync_bootstrap({});
        assert.equal(out.open_visit.id, 77);
        assert.ok('routes' in out && 'customers' in out, 'contract cũ giữ nguyên');
    });

    it('sync_bootstrap không lượt treo → open_visit = null (khoá LUÔN có mặt)', async () => {
        const m = makeM({ visits: [] });
        m._rules = async () => ({});
        m._my_route_ids = async () => [];
        m._salable_products = async () => ({ products: [], price_source: 'fallback', price_error: null });
        const out = await m.sync_bootstrap({});
        assert.equal(out.open_visit, null);
        assert.ok('open_visit' in out);
    });
});
