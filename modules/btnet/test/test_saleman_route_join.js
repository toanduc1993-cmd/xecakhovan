const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const BtnetSaleman = require('../models/bt.saleman');

/**
 * B1 (đợt 2) — bt.saleman.create_customer nhận `route` (tuỳ chọn): KH vẫn TẠO THẬT như cũ,
 * KHÔNG tự tạo rt_route_line; gửi yêu cầu gia nhập tuyến (rt.customer.draft.request_route_join).
 * route không hợp lệ → KH vẫn tạo + cảnh báo mềm.
 */
const logger = { warn(...a) { (logger._w = logger._w || []).push(a); }, debug() {}, info() {}, error() {} };
function makeSaleman(fx = {}) {
    fx._lineWrites = [];
    const models = {
        'res.setting': {
            readInt: async (id, def) => def,
            readStr: async (id) => (fx.settingsStr && fx.settingsStr[id] != null ? fx.settingsStr[id] : null),
        },
        'rt.route.assignment': { search: async () => fx.assigns || [] },
        'rt.route.line': {
            first: async (dom) => {
                const flat = (dom || []).filter(Array.isArray);
                const r = (flat.find((x) => x[0] === 'route' && x[1] === '=') || [])[2];
                const c = (flat.find((x) => x[0] === 'customer' && x[1] === '=') || [])[2];
                return (fx.lines || []).find((l) => l.active !== false && l.route === r && l.customer === c) || null;
            },
            write: async (a) => { fx._lineWrites.push(a); return a; },
        },
        'rt.customer.draft': {
            request_route_join: async (a) => { fx._joinReq = a; if (fx.joinThrows) throw new Error('db down'); return { id: 501, status: 0, existed: false }; },
        },
        'wh.customer': {
            first: async () => null,
            findById: async (id) => ({ id, code: 'KH001850', name: 'KH mới' }),
            write: async (a) => { fx._written = a; return Object.assign({ id: 1850 }, a, { code: 'KH001850' }); },
        },
        'sale.customer.group': {
            first: async (d) => (fx.groups || []).find((g) => String(g[d[0][0]]) === String(d[0][2])) || null,
            search: async () => fx.groups || [],
            columns: ['id', 'code', 'name'], tableName: 'sale_customer_group',
        },
        'sale.customer.group.member': { search: async () => [], write: async (a) => a, remove: async () => 1 },
        'res.address': { find_or_create: async () => ({ id: 99 }) },
        'rt.customer.ext': {
            first: async () => null,
            upsert_by_customer: async (customer, fields) => Object.assign({ id: 1, customer }, fields),
        },
    };
    const db = { pool: {}, app: { logger }, getModel: (n) => { if (!models[n]) throw new Error('no ' + n); return models[n]; } };
    const m = new BtnetSaleman(db);
    m.context = { user: { id: 7, username: 'sale7' } };
    m._fx = fx;
    return m;
}
const BASE = () => ({
    groups: [{ id: 2, code: 'BTNETSIBUON', name: 'Sỉ buôn' }],
    settingsStr: { 'bt.saleman.segments': JSON.stringify({ N2: ['BTNETSIBUON'] }) },
    assigns: [{ route: 10, from_date: null, to_date: null }],
});
const ARG = { name: 'Tạp hoá Mới', contact_number: '0979000001', ward_id: 4567, address_raw: 'X', contact_name: 'Chị A', segment: 'N2' };

describe('B1 · bt.saleman.create_customer + route', () => {
    it('route hợp lệ (thuộc phân công, KH chưa trong tuyến) → KH tạo thật + yêu cầu chờ duyệt; KHÔNG tự tạo rt_route_line', async () => {
        const m = makeSaleman(BASE());
        const r = await m.create_customer({ ...ARG, route: 10 });
        assert.equal(r.id, 1850);                       // KH tạo thật (lên đơn được ngay)
        assert.equal(m._fx._written.created_by_saleman, 7);
        assert.deepEqual(r.route_join, { status: 'pending', route: 10, request_id: 501, existed: false });
        assert.deepEqual(m._fx._joinReq, { customer: 1850, route: 10, saleman: 7 });
        assert.equal(m._fx._lineWrites.length, 0);      // duyệt mới tạo dòng tuyến
    });
    it('route KHÔNG thuộc phân công → KH vẫn tạo, không gửi yêu cầu, có warning', async () => {
        const m = makeSaleman(BASE());
        const r = await m.create_customer({ ...ARG, route: 99 });
        assert.equal(r.id, 1850);
        assert.equal(r.route_join.status, 'skipped');
        assert.match(r.route_join.warning, /không thuộc phân công/);
        assert.equal(m._fx._joinReq, undefined);
    });
    it('KH đã ở trong tuyến đó → KH vẫn tạo, bỏ qua yêu cầu + warning', async () => {
        const fx = BASE(); fx.lines = [{ route: 10, customer: 1850, active: true }];
        const m = makeSaleman(fx);
        const r = await m.create_customer({ ...ARG, route: 10 });
        assert.equal(r.route_join.status, 'skipped');
        assert.match(r.route_join.warning, /đã có trong tuyến/);
        assert.equal(m._fx._joinReq, undefined);
    });
    it('route rác ("abc"/0) → KH vẫn tạo + warning; không gửi route → không có route_join', async () => {
        const m = makeSaleman(BASE());
        const r1 = await m.create_customer({ ...ARG, route: 'abc' });
        assert.equal(r1.route_join.status, 'skipped');
        const r2 = await m.create_customer({ ...ARG });
        assert.ok(!('route_join' in r2));
    });
    it('gửi yêu cầu lỗi (DB) → KHÔNG ném (KH đã tạo), trả skipped + warning', async () => {
        const fx = BASE(); fx.joinThrows = true;
        const m = makeSaleman(fx);
        const r = await m.create_customer({ ...ARG, route: 10 });
        assert.equal(r.id, 1850);
        assert.equal(r.route_join.status, 'skipped');
        assert.match(r.route_join.warning, /db down/);
    });
});
