const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const sync = require('../lib/sync');

describe('E-BE-3 · lib/sync — shaping thuần', () => {
    it('shapeCustomer ưu tiên address_lat/lng (join res_address)', () => {
        const c = sync.shapeCustomer({ id: 1, code: 'KH1', name: 'A', contact_number: '09', address_raw: 'HN', address_lat: 21.03, address_lng: 105.78 });
        assert.equal(c.lat, 21.03);
        assert.equal(c.lng, 105.78);
        assert.equal(c.address_text, 'HN');
        assert.deepEqual(c.groups, []);
    });

    it('shapeRoute mang đủ active/unlimited/visit_weekdays cho App tính ngày tuyến', () => {
        const r = sync.shapeRoute({
            id: 12, code: 'T-HN-01', name: 'Cầu Giấy', area: 'HN',
            active: true, unlimited: false, visit_weekdays: [2, 4],
        });
        assert.deepEqual(r, {
            id: 12, code: 'T-HN-01', name: 'Cầu Giấy', area: 'HN',
            active: true, unlimited: false, visit_weekdays: [2, 4],
        });
    });

    it('shapeRoute chuẩn hoá: visit_weekdays không phải mảng → [], active mặc định true', () => {
        const r = sync.shapeRoute({ id: 12, code: 'T', name: 'N', area: 'HN' });
        assert.deepEqual(r.visit_weekdays, []);
        assert.equal(r.active, true);      // thiếu cờ = đang dùng
        assert.equal(r.unlimited, false);
        const off = sync.shapeRoute({ id: 13, active: false, unlimited: true, visit_weekdays: null });
        assert.equal(off.active, false);
        assert.equal(off.unlimited, true);
        assert.deepEqual(off.visit_weekdays, []);
    });

    it('shapeRouteLine giữ weekdays mảng, kèm active', () => {
        const l = sync.shapeRouteLine({ id: 101, route: 12, customer: 115, freq: 'F4', weekdays: [2, 4], sequence: 1, active: true });
        assert.deepEqual(l.weekdays, [2, 4]);
        assert.equal(l.active, true);
    });

    it('maxUpdatedAt lấy mốc mới nhất, rỗng → serverTime', () => {
        const st = '2026-06-01T00:00:00.000Z';
        const token = sync.maxUpdatedAt([[{ updated_at: '2026-05-01T00:00:00Z' }, { updated_at: '2026-05-20T00:00:00Z' }]], st);
        assert.equal(token, '2026-05-20T00:00:00.000Z');
        assert.equal(sync.maxUpdatedAt([[]], st), st);
    });

    it('shapeDeleted gom tombstone theo model', () => {
        const d = sync.shapeDeleted([{ model: 'rt.route.line', ref_id: 55 }, { model: 'wh.customer', ref_id: 9 }, { model: 'rt.route.line', ref_id: 56 }]);
        assert.deepEqual(d.route_lines, [55, 56]);
        assert.deepEqual(d.customers, [9]);
    });

    it('buildBootstrap đúng shape Contract §1.1', () => {
        const out = sync.buildBootstrap({
            serverTime: '2026-06-01T08:00:00.000Z',
            rules: { checkin_radius_m: 100 },
            routes: [{ id: 12, code: 'T', name: 'N', area: 'HN', updated_at: '2026-05-01T00:00:00Z' }],
            route_lines: [{ id: 101, route: 12, customer: 115, freq: 'F4', weekdays: [2], sequence: 1, active: true }],
            customers: [{ id: 115, code: 'KH', name: 'C', address_lat: 21, address_lng: 105 }],
            products: [{ id: 992, code: 'D', name: 'Dau', list_price: 123, units: [{ unit: 1 }] }],
            surveys: [{ id: 3, name: 'S', fields: [] }],
        });
        assert.equal(out.server_time, '2026-06-01T08:00:00.000Z');
        assert.ok(out.sync_token);
        assert.equal(out.routes[0].code, 'T');
        assert.equal(out.customers[0].lat, 21);
        assert.equal(out.products[0].units.length, 1);
        assert.deepEqual(Object.keys(out).sort(), ['customers', 'price_error', 'price_source', 'products', 'route_lines', 'routes', 'rules', 'server_time', 'surveys', 'sync_token'].sort());
        // Cờ trạng thái bảng giá (BE-2, regression 455157e8): mặc định fallback khi không truyền.
        assert.equal(out.price_source, 'fallback');
        assert.equal(out.price_error, null);
    });

    it('buildDelta: token không lùi trước con trỏ cũ + có deleted/approvals', () => {
        const out = sync.buildDelta({
            serverTime: '2026-06-01T08:00:00.000Z',
            sinceToken: '2026-05-30T00:00:00.000Z',
            changed: { route_lines: [{ id: 101, route: 12, customer: 115, weekdays: [2], active: false, updated_at: '2026-05-20T00:00:00Z' }], rules: { checkin_radius_m: 100 } },
            tombstones: [{ model: 'rt.route.line', ref_id: 55 }],
            approvals: [{ kind: 'offroute', ref_id: 9, status: 1 }],
        });
        // không có record mới hơn since → token giữ ở sinceToken
        assert.equal(out.sync_token, '2026-05-30T00:00:00.000Z');
        assert.deepEqual(out.deleted.route_lines, [55]);
        assert.equal(out.approvals[0].kind, 'offroute');
        assert.equal(out.changed.route_lines[0].active, false);
        assert.equal(out.changed.rules.checkin_radius_m, 100);
    });
});

// ---- Orchestration rt.mobile qua mock db (không kết nối DB thật) ----
const RtMobile = require('../models/rt.mobile');

function makeMobile(fixtures) {
    const logger = { info() {}, debug() {}, warn() {}, error() {} };
    const models = {
        'res.setting': { search: async () => fixtures.settings || [], readStr: async (id) => (id === 'goong.maptiles_key' ? 'MAPTILES_TEST' : id === 'goong.enabled' ? 'true' : null) },
        'rt.route.assignment': { search: async () => fixtures.assignments || [] },
        'rt.route': { search: async () => fixtures.routes || [] },
        'rt.route.line': { search: async () => fixtures.lines || [] },
        'wh.customer': { search: async () => fixtures.customers || [] },
        product: { search: async () => fixtures.products || [] },
        'product.units': { search: async () => fixtures.units || [] },
        'rt.survey': { search: async () => fixtures.surveys || [] },
        'rt.tombstone': { search: async () => fixtures.tombstones || [] },
        'rt.offroute': { search: async () => fixtures.offroutes || [] },
        'rt.customer.draft': { search: async () => fixtures.drafts || [] },
    };
    const db = {
        pool: {},
        app: { logger, getContext: () => ({}) },
        getModel: (n) => {
            if (!models[n]) throw new Error('no model ' + n);
            return models[n];
        },
    };
    const m = new RtMobile(db);
    m.context = { user: { id: 7 } };
    return m;
}

describe('E-BE-3 · rt.mobile.sync_bootstrap (mock db)', () => {
    it('không có tuyến → gói rỗng nhưng đủ rules + shape', async () => {
        const m = makeMobile({ assignments: [] });
        const r = await m.sync_bootstrap({ device: 'd1' });
        assert.deepEqual(r.routes, []);
        assert.equal(r.rules.checkin_radius_m, 100);
        assert.ok(r.sync_token);
    });

    it('có tuyến → trả routes/lines/customers/products/surveys của sale', async () => {
        const m = makeMobile({
            assignments: [{ route: 12 }],
            routes: [{ id: 12, code: 'T-HN-01', name: 'Cầu Giấy', area: 'HN', updated_at: '2026-05-01T00:00:00Z' }],
            lines: [{ id: 101, route: 12, customer: 115, freq: 'F4', weekdays: [2, 4], sequence: 1, active: true }],
            customers: [{ id: 115, code: 'KH', name: 'Yến Linh', contact_number: '097', address_raw: 'HN', address_lat: 21.03, address_lng: 105.78 }],
            products: [{ id: 992, code: 'DAUAN1', name: 'Dầu ăn', list_price: 123 }],
            units: [{ product: 992, unit: 1, barcode: 'b1' }],
            surveys: [{ id: 3, name: 'Khảo sát', fields: [], active: true }],
        });
        const r = await m.sync_bootstrap({ device: 'd1' });
        assert.equal(r.routes[0].code, 'T-HN-01');
        assert.equal(r.route_lines[0].customer, 115);
        assert.equal(r.customers[0].lat, 21.03);
        assert.equal(r.products[0].units.length, 1);
        assert.equal(r.surveys[0].id, 3);
        assert.equal(r.rules.goong_maptiles_key, 'MAPTILES_TEST');
        assert.ok(r.rules.goong_style_url.indexOf('MAPTILES_TEST') >= 0);
    });
});

describe('E-BE-3 · rt.mobile.sync_delta (mock db)', () => {
    it('trả changed + deleted (tombstone) + approvals theo sale', async () => {
        const m = makeMobile({
            assignments: [{ route: 12 }],
            routes: [],
            lines: [{ id: 101, route: 12, customer: 115, weekdays: [2], active: false, updated_at: '2026-06-01T00:00:00Z' }],
            customers: [{ id: 115, code: 'KH', name: 'C', address_lat: 21, address_lng: 105 }],
            tombstones: [{ model: 'rt.route.line', ref_id: 55 }],
            offroutes: [{ id: 9, status: 1 }],
            drafts: [{ id: 4, status: 2, reject_reason: 'Thiếu ĐKKD' }],
        });
        const r = await m.sync_delta({ sync_token: '2026-05-30T00:00:00.000Z' });
        assert.deepEqual(r.deleted.route_lines, [55]);
        assert.equal(r.changed.route_lines[0].active, false);
        const off = r.approvals.find((a) => a.kind === 'offroute');
        const draft = r.approvals.find((a) => a.kind === 'customer_draft');
        assert.equal(off.status, 1);
        assert.equal(draft.reason, 'Thiếu ĐKKD');
    });
});

describe('65A · sync rules mang visit_steps + required_steps (bootstrap + delta)', () => {
    const cfg = [
        { step: 'checkin', present: true, required: true },
        { step: 'stock_check', present: true, required: true },
        { step: 'order', present: false, required: false },
        { step: 'display_photo', present: true, required: false },
        { step: 'note', present: true, required: false },
        { step: 'checkout', present: true, required: true },
    ];

    it('bootstrap: chưa cấu hình → visit_steps mặc định 6 bước + required_steps cũ (tương thích App cũ)', async () => {
        const m = makeMobile({ assignments: [] });
        const r = await m.sync_bootstrap({ device: 'd1' });
        assert.equal(r.rules.visit_steps.length, 6);
        assert.deepEqual(r.rules.required_steps, ['checkin', 'checkout']);
    });

    it('bootstrap: đã cấu hình → visit_steps đúng thứ tự + required_steps DẪN XUẤT', async () => {
        const m = makeMobile({ assignments: [], settings: [{ id: 'route.visit_steps', _value: JSON.stringify(cfg) }] });
        const r = await m.sync_bootstrap({ device: 'd1' });
        assert.deepEqual(r.rules.visit_steps.map((x) => x.step), ['checkin', 'stock_check', 'order', 'display_photo', 'note', 'checkout']);
        assert.deepEqual(r.rules.required_steps, ['checkin', 'stock_check', 'checkout']);
    });

    it('delta: changed.rules cũng mang visit_steps + required_steps', async () => {
        const m = makeMobile({ assignments: [], settings: [{ id: 'route.visit_steps', _value: JSON.stringify(cfg) }] });
        const r = await m.sync_delta({ sync_token: '2026-05-30T00:00:00.000Z' });
        assert.equal(r.changed.rules.visit_steps.length, 6);
        assert.deepEqual(r.changed.rules.required_steps, ['checkin', 'stock_check', 'checkout']);
    });
});
