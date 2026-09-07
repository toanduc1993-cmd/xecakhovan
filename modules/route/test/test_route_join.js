const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const RtCustomerDraft = require('../models/rt.customer.draft');
const RtMobile = require('../models/rt.mobile');
const { routeIdsOfSaleman } = require('../lib/route_membership');

/**
 * B1 (đợt 2) — Yêu cầu "gia nhập tuyến" khi sale tạo KH: lưu ở rt.customer.draft
 * (license_data.route_join = {customer, route}); duyệt → rt.route.line.write; từ chối → KH vẫn còn.
 */
const logger = { info() {}, debug() {}, warn() {}, error() {} };
function baseDb(models = {}) {
    return {
        pool: {}, app: { logger, getContext: () => ({}) },
        log: async () => {}, publish: () => {},
        getModel: (n) => { if (!models[n]) throw new Error('no ' + n); const mm = models[n]; if (!mm.columns) mm.columns = []; if (!mm.tableName) mm.tableName = n.replace(/\./g, '_'); return mm; },
    };
}

describe('B1 · rt.customer.draft.request_route_join', () => {
    function make(fx) {
        const writes = [];
        const m = new RtCustomerDraft(baseDb({
            'wh.customer': { first: async (dom) => ((fx.customers || [1850]).includes(dom[0][2]) ? { id: dom[0][2] } : null) },
            'rt.route': { first: async (dom) => { fx._routeDom = dom; return (fx.routes || [10]).includes(dom[0][2]) ? { id: dom[0][2] } : null; } },
        }));
        m.context = fx.noUser ? {} : { user: { id: 7 } };
        // Idempotent dò qua first([status=0, client_uuid STARTS prefix]) — mock so prefix thật.
        m.first = async (dom) => {
            m._dom = dom;
            const prefix = (dom.find((d) => d[1] === 'STARTS') || [])[2];
            return (fx.pending || []).find((d) => d.status === 0 && String(d.client_uuid).startsWith(prefix)) || null;
        };
        m.write = async (a) => { writes.push(a); return { id: 501, status: 0 }; };
        return { m, writes };
    }
    it('tạo draft loại route_join: license_data.route_join={customer,route}, status 0, saleman=user, name có KH', async () => {
        const { m, writes } = make({});
        const r = await m.request_route_join({ customer: 1850, route: 10, saleman: 99 }); // 99 bị bỏ qua: có user
        assert.deepEqual(r, { id: 501, status: 0, existed: false });
        assert.deepEqual(writes[0].license_data, { route_join: { customer: 1850, route: 10 } });
        assert.equal(writes[0].status, 0);
        assert.equal(writes[0].saleman, 7);
        assert.match(writes[0].client_uuid, /^route_join:1850:10:\d+$/);
        assert.match(writes[0].name, /1850/);
        assert.deepEqual(m._dom[0], ['status', '=', 0]); // chỉ dò trong hàng chờ
        assert.deepEqual(m._dom[1], ['client_uuid', 'STARTS', 'route_join:1850:10:']); // cột thường, không quét JSONB
    });
    it('gọi NỘI BỘ không user (bt.saleman lấy model không context) → nhận arg.saleman', async () => {
        const { m, writes } = make({ noUser: true });
        await m.request_route_join({ customer: 1850, route: 10, saleman: 7 });
        assert.equal(writes[0].saleman, 7);
        await assert.rejects(() => m.request_route_join({ customer: 1850, route: 10 }), /người gửi/);
    });
    it('IDEMPOTENT: đã có yêu cầu chờ duyệt cùng (customer, route) → trả lại, KHÔNG tạo thêm', async () => {
        const { m, writes } = make({ pending: [{ id: 400, status: 0, client_uuid: 'route_join:1850:10:1700000000000' }] });
        const r = await m.request_route_join({ customer: 1850, route: 10 });
        assert.deepEqual(r, { id: 400, status: 0, existed: true });
        assert.equal(writes.length, 0);
    });
    it('cùng KH nhưng tuyến khác / yêu cầu đã từ chối (status 2) → KHÔNG tính trùng, gửi lại được', async () => {
        const { m, writes } = make({ routes: [10, 11], pending: [
            { id: 400, status: 0, client_uuid: 'route_join:1850:11:1700000000000' },
            { id: 401, status: 2, client_uuid: 'route_join:1850:10:1700000000000' },
        ] });
        await m.request_route_join({ customer: 1850, route: 10 });
        assert.equal(writes.length, 1);
    });
    it('KH không tồn tại / tuyến không tồn tại hoặc ngừng dùng → lỗi rõ, không vào hàng đợi', async () => {
        const fx = {};
        const { m, writes } = make(fx);
        await assert.rejects(() => m.request_route_join({ customer: 9999, route: 10 }), /Không tìm thấy khách hàng #9999/);
        await assert.rejects(() => m.request_route_join({ customer: 1850, route: 77 }), /Không tìm thấy tuyến #77/);
        assert.deepEqual(fx._routeDom, [['id', '=', 77], ['active', '=', true]]);
        assert.equal(writes.length, 0);
    });
    it('thiếu customer/route → lỗi rõ', async () => {
        const { m } = make({});
        await assert.rejects(() => m.request_route_join({ route: 10 }), /khách hàng/);
        await assert.rejects(() => m.request_route_join({ customer: 1 }), /tuyến/);
    });
});

describe('B1 · duyệt / từ chối yêu cầu gia nhập tuyến', () => {
    function make(fx) {
        const lineWrites = [];
        const writes = [];
        const db = baseDb({
            'wh.customer': { first: async () => null, write: async () => { throw new Error('KHÔNG được tạo KH mới'); } },
            'rt.customer.ext': { save_full: async () => { throw new Error('KHÔNG được sửa KH'); } },
            'rt.route.line': {
                first: async () => fx.existingLine || null,
                write: async (a) => { lineWrites.push(a); return Object.assign({ id: 77 }, a); },
            },
        });
        const m = new RtCustomerDraft(db);
        m.context = { user: { id: 11, username: 'asm' } };
        m.findById = async () => fx.draft;
        m.write = async (a) => { writes.push(a); return { id: a.id, status: a.status }; };
        return { m, writes, lineWrites };
    }
    const DRAFT = { id: 5, saleman: 7, status: 0, license_data: { route_join: { customer: 1850, route: 10 } } };

    it('approve → rt.route.line.write({route, customer, active}) QUA MODEL + status=1, approver, approved_at, created_customer=KH', async () => {
        const { m, writes, lineWrites } = make({ draft: DRAFT });
        const r = await m.approve({ id: 5 });
        assert.deepEqual(lineWrites, [{ route: 10, customer: 1850, active: true }]);
        assert.equal(writes[0].status, 1);
        assert.equal(writes[0].approver, 11);
        assert.ok(writes[0].approved_at instanceof Date);
        assert.equal(writes[0].created_customer, 1850);
        assert.equal(r.route, 10);
        assert.equal(r.line_existed, false);
    });
    it('approve khi KH ĐÃ ở trong tuyến (thêm tay trước) → không tạo dòng thứ 2, vẫn duyệt xong', async () => {
        const { m, writes, lineWrites } = make({ draft: DRAFT, existingLine: { id: 3, route: 10, customer: 1850, active: true } });
        const r = await m.approve({ id: 5 });
        assert.equal(lineWrites.length, 0);
        assert.equal(writes[0].status, 1);
        assert.equal(r.line_existed, true);
    });
    it('reject → status=2 + lý do, KHÔNG đụng rt.route.line (KH vẫn tồn tại, không vào tuyến)', async () => {
        const { m, writes, lineWrites } = make({ draft: DRAFT });
        await m.reject({ id: 5, reason: 'Sai tuyến' });
        assert.equal(lineWrites.length, 0);
        assert.equal(writes[0].status, 2);
        assert.equal(writes[0].reject_reason, 'Sai tuyến');
    });
    it('GUARD: duyệt/từ chối lại yêu cầu ĐÃ xử lý (status 1/2) hoặc không tồn tại → lỗi, KHÔNG tạo dòng tuyến', async () => {
        const rejected = make({ draft: { ...DRAFT, status: 2 } });
        await assert.rejects(() => rejected.m.approve({ id: 5 }), /đã được xử lý/);
        assert.equal(rejected.lineWrites.length, 0);
        const approved = make({ draft: { ...DRAFT, status: 1 } });
        await assert.rejects(() => approved.m.reject({ id: 5, reason: 'x' }), /đã được xử lý/);
        assert.equal(approved.writes.length, 0);
        const missing = make({ draft: null });
        await assert.rejects(() => missing.m.approve({ id: 5 }), /Không tìm thấy yêu cầu #5/);
    });
});

describe('B1 · pending() + history() hiện KH + tuyến đề xuất + sale, type route_join', () => {
    const T1 = new Date('2026-09-01T03:00:00Z');
    function make(fx) {
        const db = baseDb({
            'user': { search: async () => [{ id: 7, username: 'sale01', name: 'CVKD Bình' }, { id: 11, name: 'ASM Vân' }] },
            'wh.customer': {
                first: async () => ({ id: 1850, code: 'KH1850', name: 'Tạp hoá Mới' }),
                search: async () => [{ id: 1850, code: 'KH1850', name: 'Tạp hoá Mới' }],
            },
            'rt.customer.ext': { first: async () => null, search: async () => [] },
            'rt.route': { search: async (dom) => { fx._routeDom = dom; return [{ id: 10, code: 'T2-PT', name: 'Tuyến T2 Phú Thọ' }]; } },
        });
        const m = new RtCustomerDraft(db);
        m.context = { user: { id: 11 } };
        m.search = async () => fx.drafts;
        m.count = async () => fx.drafts.length;
        return m;
    }
    it('pending: type route_join + customer_code/name + route_code/name + saleman_name (KH gom 1 truy vấn IN)', async () => {
        const fx = { drafts: [
            { id: 5, saleman: 7, status: 0, created_at: T1, license_data: { route_join: { customer: 1850, route: 10 } } },
            { id: 6, saleman: 7, status: 0, created_at: T1, license_data: { route_join: { customer: 1850, route: 10 } } },
        ] };
        const m = make(fx);
        let custSearch = 0, custFirst = 0;
        const C = m.db.getModel('wh.customer');
        const origSearch = C.search; C.search = async (...a) => { custSearch += 1; return origSearch(...a); };
        const origFirst = C.first; C.first = async (...a) => { custFirst += 1; return origFirst(...a); };
        const [row] = await m.pending();
        assert.equal(custSearch, 1);
        assert.equal(custFirst, 0);
        assert.equal(row.type, 'route_join');
        assert.equal(row.customer_code, 'KH1850');
        assert.equal(row.customer_name, 'Tạp hoá Mới');
        assert.equal(row.route, 10);
        assert.equal(row.route_code, 'T2-PT');
        assert.equal(row.route_name, 'Tuyến T2 Phú Thọ');
        assert.equal(row.saleman_name, 'CVKD Bình');
        assert.deepEqual(fx._routeDom[0], ['id', 'IN', [10]]);
    });
    it('history: bị từ chối → type route_join + result rejected + lý do + tuyến', async () => {
        const fx = { drafts: [{ id: 5, saleman: 7, approver: 11, status: 2, reject_reason: 'Sai tuyến', created_at: T1, approved_at: T1, license_data: { route_join: { customer: 1850, route: 10 } } }] };
        const r = await make(fx).history({});
        const row = r.rows[0];
        assert.equal(row.type, 'route_join');
        assert.equal(row.result, 'rejected');
        assert.equal(row.reject_reason, 'Sai tuyến');
        assert.equal(row.customer_code, 'KH1850');
        assert.equal(row.route_code, 'T2-PT');
        assert.equal(row.approver_name, 'ASM Vân');
    });
    it('không có draft route_join → KHÔNG truy vấn rt.route (mock cũ thiếu model vẫn chạy)', async () => {
        const m = new RtCustomerDraft(baseDb({
            'user': { search: async () => [] },
            'wh.customer': { first: async () => null, search: async () => [] },
            'rt.customer.ext': { first: async () => null, search: async () => [] },
        }));
        m.context = { user: { id: 11 } };
        m.search = async () => [{ id: 1, saleman: 7, status: 0, name: 'KH mới', license_data: {} }];
        const [row] = await m.pending();
        assert.equal(row.type, 'new');
    });
});

describe('B1 · rt.mobile._approvals gắn type/customer/route cho draft route_join (additive)', () => {
    it('kind vẫn customer_draft; thêm type=route_join, customer, route; draft thường không có type', async () => {
        const db = baseDb({
            'rt.offroute': { search: async () => [] },
            'rt.customer.draft': { search: async () => [
                { id: 5, status: 1, license_data: { route_join: { customer: 1850, route: 10 } } },
                { id: 6, status: 2, reject_reason: 'x', license_data: { edit_for: 1 } },
            ] },
        });
        const m = new RtMobile(db);
        m.context = { user: { id: 7 } };
        const out = await m._approvals(null);
        assert.deepEqual(out[0], { kind: 'customer_draft', ref_id: 5, status: 1, type: 'route_join', customer: 1850, route: 10 });
        assert.deepEqual(out[1], { kind: 'customer_draft', ref_id: 6, status: 2, reason: 'x' });
    });
});

describe('B1 · routeIdsOfSaleman (public) — assignment hiệu lực', () => {
    it('lọc from/to_date theo ngày, khử trùng', async () => {
        const db = baseDb({ 'rt.route.assignment': { search: async () => [
            { route: 10, from_date: null, to_date: null },
            { route: 10, from_date: null, to_date: null },
            { route: 11, from_date: '2099-01-01', to_date: null },
        ] } });
        assert.deepEqual(await routeIdsOfSaleman(db, 7), [10]);
    });
});
