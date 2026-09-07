const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const RtCustomerSaleman = require('../models/rt.customer.saleman');
const RtMobile = require('../models/rt.mobile');
const BtnetSaleman = require('../../btnet/models/bt.saleman');
const { directCustomerIdsOfSaleman, unionCustomerIdsOfSaleman } = require('../lib/route_membership');
const { mapAssignRow } = require('../lib/customer_saleman_template');

/**
 * C1 (đợt 2) — "Điểm bán theo Sale": bảng gán trực tiếp rt_customer_saleman + hợp 3 nguồn
 * (tuyến ∪ gán trực tiếp ∪ tự tạo) cho màn BE và sync App; tombstone KH khi gỡ hết nguồn.
 */
const logger = { info() {}, debug() {}, warn() {}, error() {} };
function baseDb(models = {}) {
    return {
        pool: {}, app: { logger, getContext: () => ({}) },
        getModel: (n) => { if (!models[n]) throw new Error('no model ' + n); const mm = models[n]; if (!mm.columns) mm.columns = []; if (!mm.tableName) mm.tableName = n.replace(/\./g, '_'); return mm; },
    };
}
const dom = (d, field, op) => ((d || []).filter(Array.isArray).find((x) => x[0] === field && (!op || x[1] === op)) || [])[2];

function makeModel(fx) {
    fx.rows = fx.rows || [];         // rt_customer_saleman hiện có
    fx.tombs = [];
    const db = baseDb({
        'wh.customer': {
            search: async (d) => {
                const ids = dom(d, 'id', 'IN');
                const codes = dom(d, 'code', 'IN');
                const cb = dom(d, 'created_by_saleman', '=');
                let list = fx.customers || [];
                if (ids) list = list.filter((c) => ids.includes(c.id));
                if (codes) list = list.filter((c) => codes.includes(c.code));
                if (cb != null) list = list.filter((c) => c.created_by_saleman === cb);
                if (dom(d, 'created_by_saleman', '<>') === null) list = list.filter((c) => c.created_by_saleman != null);
                return list;
            },
        },
        'user': { search: async (d) => { const names = dom(d, 'username', 'IN'); return (fx.users || []).filter((u) => !names || names.includes(u.username)); } },
        'rt.route.assignment': { search: async () => fx.assigns || [] },
        'rt.route': { search: async (d) => { const ids = dom(d, 'id', 'IN'); return (fx.routes || []).filter((r) => !ids || ids.includes(r.id)); } },
        'rt.route.line': { search: async (d) => { const ids = dom(d, 'route', 'IN'); return (fx.lines || []).filter((l) => l.active !== false && (!ids || ids.includes(l.route))); } },
        'rt.tombstone': { write: async (a) => { fx.tombs.push(a); return a; } },
    });
    const m = new RtCustomerSaleman(db);
    m.context = { user: { id: 11, username: 'asm' } };
    // rt_customer_saleman: search tôn trọng saleman= / customer IN; write push; remove theo id IN
    m.search = async (d) => {
        const sm = dom(d, 'saleman', '='); const ids = dom(d, 'customer', 'IN');
        return fx.rows.filter((r) => (sm == null || r.saleman === sm) && (!ids || ids.includes(r.customer)));
    };
    m.write = async (a) => { const rec = Object.assign({ id: fx.rows.length + 1 }, a); fx.rows.push(rec); return rec; };
    m.remove = async (d) => { const ids = dom(d, 'id', 'IN'); fx.rows = fx.rows.filter((r) => !ids.includes(r.id)); return { rowCount: ids.length }; };
    m._fx = fx;
    return m;
}

const CUSTS = [
    { id: 101, code: 'KH101', name: 'Tạp hoá A', address_raw: 'Xóm 1', contact_number: '0901', created_by_saleman: null },
    { id: 102, code: 'KH102', name: 'Tạp hoá B', address_raw: 'Xóm 2', contact_number: '0902', created_by_saleman: 7 },
    { id: 103, code: 'KH103', name: 'Tạp hoá C', address_raw: 'Xóm 3', contact_number: '0903', created_by_saleman: null },
];

describe('C1 · rt.customer.saleman.assign / unassign', () => {
    it('assign: ghi dòng manual + assigned_by/assigned_at; cặp đã có → bỏ qua (idempotent); KH lạ → lỗi, không ghi', async () => {
        const m = makeModel({ customers: CUSTS, rows: [{ id: 1, customer: 101, saleman: 7, source: 'manual' }] });
        const r = await m.assign({ saleman: 7, customers: [101, 103, '103'] });
        assert.equal(r.added, 1);
        assert.equal(r.skipped, 1);
        const row = m._fx.rows.find((x) => x.customer === 103);
        assert.equal(row.source, 'manual');
        assert.equal(row.assigned_by, 11);
        assert.ok(row.assigned_at instanceof Date);
        await assert.rejects(() => m.assign({ saleman: 7, customers: [999] }), /Không tìm thấy điểm bán #999/);
        assert.equal(m._fx.rows.length, 2);
        await assert.rejects(() => m.assign({ customers: [101] }), /saleman/);
        await assert.rejects(() => m.assign({ saleman: 7, customers: [] }), /Chưa chọn/);
    });
    it('assign source="created" giữ nguồn; source lạ → manual', async () => {
        const m = makeModel({ customers: CUSTS });
        await m.assign({ saleman: 7, customers: [102], source: 'created' });
        await m.assign({ saleman: 7, customers: [101], source: 'xyz' });
        assert.equal(m._fx.rows.find((x) => x.customer === 102).source, 'created');
        assert.equal(m._fx.rows.find((x) => x.customer === 101).source, 'manual');
    });
    it('unassign: gỡ dòng MANUAL; KH KHÔNG còn nguồn khác → tombstone wh.customer kèm saleman; còn trong tuyến → không tombstone; dòng created KHÔNG gỡ (skipped_created)', async () => {
        const m = makeModel({
            customers: CUSTS,
            rows: [{ id: 1, customer: 101, saleman: 7, source: 'manual' }, { id: 2, customer: 102, saleman: 7, source: 'created' }, { id: 3, customer: 103, saleman: 7, source: 'manual' }],
            assigns: [{ route: 10, from_date: null, to_date: null }],
            lines: [{ route: 10, customer: 103, active: true }], // 103 vẫn trong tuyến
        });
        const r = await m.unassign({ saleman: 7, customers: [101, 102, 103] });
        assert.equal(r.removed, 2);
        assert.deepEqual(r.skipped_created, [102]); // sale tự tạo → không gỡ (no-op đánh lừa)
        assert.deepEqual(r.tombstoned, [101]);      // 103 trong tuyến → giữ
        assert.deepEqual(m._fx.tombs.map((t) => ({ model: t.model, ref_id: t.ref_id, saleman: t.saleman })), [{ model: 'wh.customer', ref_id: 101, saleman: 7 }]);
        assert.ok(m._fx.tombs[0].at instanceof Date);
        assert.deepEqual(m._fx.rows.map((x) => x.customer), [102]);
    });
    it('unassign: KH thuộc phân công SẮP TỚI (from_date ngày mai) → vẫn coi là có nguồn, KHÔNG tombstone', async () => {
        const tomorrow = new Date(Date.now() + 86400 * 1000).toISOString().slice(0, 10);
        const m = makeModel({
            customers: CUSTS,
            rows: [{ id: 1, customer: 101, saleman: 7, source: 'manual' }],
            assigns: [{ route: 10, from_date: tomorrow, to_date: null }],
            lines: [{ route: 10, customer: 101, active: true }],
        });
        const r = await m.unassign({ saleman: 7, customers: [101] });
        assert.equal(r.removed, 1);
        assert.deepEqual(r.tombstoned, []);
        // phân công ĐÃ HẾT HẠN → không còn nguồn → tombstone
        const m2 = makeModel({ customers: CUSTS, rows: [{ id: 1, customer: 101, saleman: 7, source: 'manual' }], assigns: [{ route: 10, from_date: null, to_date: '2020-01-01' }], lines: [{ route: 10, customer: 101, active: true }] });
        assert.deepEqual((await m2.unassign({ saleman: 7, customers: [101] })).tombstoned, [101]);
    });
    it('unassign KH không có dòng gán → removed 0, không tombstone', async () => {
        const m = makeModel({ customers: CUSTS });
        const r = await m.unassign({ saleman: 7, customers: [101] });
        assert.deepEqual(r, { saleman: 7, removed: 0, skipped_created: [], tombstoned: [] });
    });
    it('assign: 2 request đồng thời cùng cặp → lỗi unique được tính là skipped, không ném', async () => {
        const m = makeModel({ customers: CUSTS });
        m.write = async () => { throw new Error('duplicate key value violates unique constraint'); };
        const r = await m.assign({ saleman: 7, customers: [101] });
        assert.deepEqual([r.added, r.skipped], [0, 1]);
    });
});

describe('C1 · by_saleman — hợp 3 nguồn, mỗi KH 1 dòng, cột Nguồn + tuyến, direct = gỡ được', () => {
    it('trong tuyến + gán tay + tự tạo; KH vừa trong tuyến vừa gán tay → 1 dòng 2 nguồn', async () => {
        const m = makeModel({
            customers: CUSTS,
            rows: [{ id: 1, customer: 101, saleman: 7, source: 'manual', assigned_at: new Date('2026-09-01T00:00:00Z') }, { id: 2, customer: 102, saleman: 7, source: 'created' }],
            assigns: [{ route: 10, from_date: null, to_date: null }, { route: 11, from_date: '2099-01-01', to_date: null }],
            routes: [{ id: 10, code: 'T2-PT', name: 'Tuyến T2' }, { id: 11, code: 'X', name: 'Chưa hiệu lực' }],
            lines: [{ route: 10, customer: 101, active: true }, { route: 10, customer: 103, active: true }, { route: 11, customer: 103, active: true }],
        });
        const r = await m.by_saleman({ saleman: 7 });
        assert.equal(r.total, 3);
        const by = {}; for (const x of r.rows) by[x.customer] = x;
        assert.deepEqual(by[101].sources, ['manual', 'route']);
        assert.equal(by[101].direct, true);
        assert.equal(by[101].routes, 'T2-PT');
        assert.equal(by[101].source_text, 'Gán tay · Trong tuyến');
        assert.deepEqual(by[102].sources, ['created']);
        assert.equal(by[102].direct, false); // chỉ 'created' → không gỡ ở màn này (KH vẫn thuộc sale qua created_by_saleman)
        assert.deepEqual(by[103].sources, ['route']);
        assert.equal(by[103].direct, false); // chỉ trong tuyến → gỡ ở màn tuyến
        assert.equal(by[103].routes, 'T2-PT'); // tuyến 11 chưa hiệu lực → không tính
        assert.deepEqual(r.rows.map((x) => x.code), ['KH101', 'KH102', 'KH103']); // sort theo mã
        assert.ok(!('id' in r.rows[0]) && r.rows[0].code, 'không hiện id thô');
    });
    it('sale chưa có gì → rows rỗng', async () => {
        const m = makeModel({ customers: CUSTS });
        assert.deepEqual(await m.by_saleman({ saleman: 8 }), { saleman: 8, rows: [], total: 0 });
    });
});

describe('C1 · import_assign (Mã KH · username) — dry-run/xác nhận, lỗi từng dòng, đã gán bỏ qua', () => {
    const fxBase = () => ({
        customers: CUSTS,
        users: [{ id: 7, username: 'sale7', name: 'Sale Bảy' }],
        rows: [{ id: 1, customer: 101, saleman: 7, source: 'manual' }],
    });
    const ROWS = [
        { code: 'KH101', username: 'sale7' },   // đã gán → skip
        { code: 'KH102', username: 'SALE7' },   // username không phân biệt hoa thường → create
        { code: 'KH102', username: 'sale7' },   // trùng trong file → skip
        { code: 'KH999', username: 'sale7' },   // KH lạ → error
        { code: 'KH103', username: 'nobody' },  // sale lạ → error
        { code: '', username: 'sale7' },        // thiếu → invalid
    ];
    it('dryRun → preview + summary, KHÔNG ghi', async () => {
        const m = makeModel(fxBase());
        const r = await m.import_assign({ rows: ROWS, dryRun: true });
        assert.equal(r.dryRun, true);
        assert.deepEqual(r.summary, { create: 1, skip: 2, invalid: 1, error: 2 });
        assert.equal(r.preview.find((p) => p.row === 3).status, 'create');
        assert.match(r.preview.find((p) => p.row === 3).message, /Tạp hoá B → Sale Bảy/);
        assert.equal(m._fx.rows.length, 1);
    });
    it('ghi thật → created 1, skipped 2, errors 2; dòng ghi có source manual + assigned_by', async () => {
        const m = makeModel(fxBase());
        const r = await m.import_assign({ rows: ROWS });
        assert.equal(r.created, 1);
        assert.equal(r.skipped, 2);
        assert.equal(r.errors.length, 2);
        const row = m._fx.rows.find((x) => x.customer === 102);
        assert.equal(row.saleman, 7);
        assert.equal(row.source, 'manual');
        assert.equal(row.assigned_by, 11);
    });
    it('mapAssignRow: nhận alias header; dòng trống → null', () => {
        assert.deepEqual(mapAssignRow({ 'Mã KH': ' KH1 ', 'Username sale': 'a' }), { code: 'KH1', username: 'a' });
        assert.deepEqual(mapAssignRow({ 'Mã khách hàng': 'KH1', 'Username': 'b' }), { code: 'KH1', username: 'b' });
        assert.equal(mapAssignRow({ 'Mã KH': '', 'Username sale': '' }), null);
    });
});

describe('C1 · seed_from_created — dry-run đúng số, idempotent', () => {
    it('dry-run: đếm KH có created_by_saleman, trừ cặp đã có; apply → ghi source created; chạy lại → 0', async () => {
        const m = makeModel({ customers: CUSTS.concat([{ id: 104, code: 'KH104', name: 'D', created_by_saleman: 8, created_at: new Date('2026-08-01T00:00:00Z') }]), rows: [{ id: 1, customer: 102, saleman: 7, source: 'created' }] });
        const dry = await m.seed_from_created({});
        assert.deepEqual(dry, { apply: false, total_created_by: 2, existing: 1, to_insert: 1, inserted: 0 });
        assert.equal(m._fx.rows.length, 1);
        const ap = await m.seed_from_created({ apply: true });
        assert.equal(ap.inserted, 1);
        const row = m._fx.rows.find((x) => x.customer === 104);
        assert.equal(row.source, 'created');
        assert.equal(row.saleman, 8);
        assert.equal(row.assigned_at.toISOString(), '2026-08-01T00:00:00.000Z');
        const again = await m.seed_from_created({ apply: true });
        assert.equal(again.to_insert, 0);
        assert.equal(m._fx.rows.length, 2);
    });
});

describe('C1 · route_membership: directCustomerIdsOfSaleman / unionCustomerIdsOfSaleman', () => {
    const db = baseDb({
        'rt.customer.saleman': { search: async () => [{ customer: 101 }, { customer: 102 }] },
        'wh.customer': { search: async () => [{ id: 102 }, { id: 105 }] },
        'rt.route.assignment': { search: async () => [{ route: 10, from_date: null, to_date: null }] },
        'rt.route.line': { search: async () => [{ customer: 103 }, { customer: 101 }] },
    });
    it('direct = gán trực tiếp ∪ tự tạo (khử trùng)', async () => {
        assert.deepEqual((await directCustomerIdsOfSaleman(db, 7)).sort(), [101, 102, 105]);
    });
    it('union = tuyến ∪ direct', async () => {
        assert.deepEqual((await unionCustomerIdsOfSaleman(db, 7)).sort(), [101, 102, 103, 105]);
    });
});

describe('C1 · isCustomerInSalemanScope — guard theo HỢP 3 nguồn (sửa toạ độ / yêu cầu sửa KH / xem đơn)', () => {
    const { isCustomerInSalemanScope } = require('../lib/route_membership');
    function db(fx) {
        return baseDb({
            'rt.route.assignment': { search: async () => fx.assigns || [] },
            'rt.route.line': { first: async (d) => ((fx.lines || []).find((l) => l.customer === dom(d, 'customer', '=')) || null) },
            'rt.customer.saleman': { first: async (d) => ((fx.direct || []).includes(dom(d, 'customer', '=')) ? { id: 1 } : null) },
            'wh.customer': { first: async (d) => ((fx.created || []).includes(dom(d, 'id', '=')) ? { id: 1 } : null) },
        });
    }
    it('trong tuyến / gán tay / tự tạo → true; không nguồn nào → false', async () => {
        const fx = { assigns: [{ route: 10, from_date: null, to_date: null }], lines: [{ route: 10, customer: 1 }], direct: [2], created: [3] };
        assert.equal(await isCustomerInSalemanScope(db(fx), 7, 1), true);
        assert.equal(await isCustomerInSalemanScope(db(fx), 7, 2), true);
        assert.equal(await isCustomerInSalemanScope(db(fx), 7, '3'), true);
        assert.equal(await isCustomerInSalemanScope(db(fx), 7, 4), false);
    });
    it('thiếu model gán / wh.customer không có first → fail-closed (chỉ còn tuyến)', async () => {
        const d = baseDb({ 'rt.route.assignment': { search: async () => [] }, 'rt.route.line': { first: async () => null }, 'wh.customer': { search: async () => [] } });
        assert.equal(await isCustomerInSalemanScope(d, 7, 9), false);
    });
});

describe('C1 · rt.mobile sync theo phạm vi HỢP + tombstone KH theo sale', () => {
    function makeMobile(fx) {
        const db = baseDb({
            'res.setting': { search: async () => [], readStr: async () => null },
            'rt.route.assignment': { search: async () => fx.assigns || [] },
            'rt.route': { search: async () => fx.routes || [] },
            'rt.route.line': { search: async () => fx.lines || [] },
            'wh.customer': {
                search: async (d) => {
                    const ids = dom(d, 'id', 'IN');
                    if (ids) return (fx.customers || []).filter((c) => ids.includes(c.id));
                    if (dom(d, 'created_by_saleman', '=') != null) return fx.created || [];
                    return [];
                },
            },
            'rt.customer.saleman': { search: async (d) => { fx._directDom = d; return fx.direct || []; } },
            product: { search: async () => [] },
            'product.units': { search: async () => [] },
            'rt.survey': { search: async () => [] },
            'rt.tombstone': { search: async (d) => { const model = dom(d, 'model', '='); return (fx.tombstones || []).filter((t) => t.model === model); } },
            'rt.offroute': { search: async () => [] },
            'rt.customer.draft': { search: async () => [] },
            'rt.visit': { STATUS: { IN_PROGRESS: 1 }, search: async () => [] },
        });
        const m = new RtMobile(db);
        m.context = { user: { id: 7 } };
        return m;
    }
    const CUST = [{ id: 101, code: 'KH101', name: 'A' }, { id: 102, code: 'KH102', name: 'B' }, { id: 103, code: 'KH103', name: 'C' }];

    it('bootstrap: chưa có tuyến nhưng có gán trực tiếp/tự tạo → customers vẫn có (routes rỗng)', async () => {
        const m = makeMobile({ assigns: [], customers: CUST, direct: [{ customer: 101 }], created: [{ id: 102 }] });
        const r = await m.sync_bootstrap({});
        assert.deepEqual(r.routes, []);
        assert.deepEqual(r.customers.map((c) => c.id).sort(), [101, 102]);
    });
    it('bootstrap: có tuyến → customers = hợp (tuyến ∪ gán ∪ tự tạo), không trùng', async () => {
        const m = makeMobile({
            assigns: [{ route: 10 }], routes: [{ id: 10, code: 'T', name: 'N' }],
            lines: [{ id: 1, route: 10, customer: 103, active: true }, { id: 2, route: 10, customer: 101, active: true }],
            customers: CUST, direct: [{ customer: 101 }], created: [{ id: 102 }],
        });
        const r = await m.sync_bootstrap({});
        assert.deepEqual(r.customers.map((c) => c.id).sort(), [101, 102, 103]);
    });
    it('delta: gán trực tiếp mới (updated_at > token) → KH xuất hiện ở changed.customers; tombstone wh.customer theo sale → deleted.customers', async () => {
        const m = makeMobile({
            assigns: [], customers: CUST, direct: [{ customer: 101 }],
            tombstones: [{ model: 'wh.customer', ref_id: 103, saleman: 7 }, { model: 'rt.route.line', ref_id: 55, route: 10 }],
        });
        const r = await m.sync_delta({ sync_token: '2026-09-01T00:00:00.000Z' });
        assert.deepEqual(r.changed.customers.map((c) => c.id), [101]);
        assert.deepEqual(r.deleted.customers, [103]);
        assert.deepEqual(r.deleted.route_lines, []); // không có tuyến → không đọc tombstone dòng tuyến
        assert.ok(JSON.stringify(m.db.getModel('rt.customer.saleman') && r).length); // sanity
    });
    it('delta: KH gán TAY đổi hồ sơ sau token (dòng gán không đổi) → vẫn xuống changed.customers', async () => {
        const fx = { assigns: [], customers: CUST, direct: [{ customer: 101 }, { customer: 102 }] };
        const m = makeMobile(fx);
        // rt.customer.saleman: có token → lần 1 (lọc updated_at) trả rỗng, lần 2 (không lọc) trả cả 2;
        // wh.customer: id IN + updated_at > token → chỉ 102 đổi hồ sơ.
        const RS = m.db.getModel('rt.customer.saleman');
        RS.search = async (d) => (dom(d, 'updated_at', '>') ? [] : fx.direct);
        const C = m.db.getModel('wh.customer');
        const orig = C.search;
        C.search = async (d) => {
            const ids = dom(d, 'id', 'IN');
            if (ids && dom(d, 'updated_at', '>')) return [{ id: 102 }];
            return orig(d);
        };
        const r = await m.sync_delta({ sync_token: '2026-09-01T00:00:00.000Z' });
        assert.deepEqual(r.changed.customers.map((c) => c.id), [102]);
    });
    it('delta: KH bị gỡ rồi gán lại (có trong changed) → KHÔNG gửi deleted cho KH đó', async () => {
        const m = makeMobile({ assigns: [], customers: CUST, direct: [{ customer: 103 }], tombstones: [{ model: 'wh.customer', ref_id: 103, saleman: 7 }] });
        const r = await m.sync_delta({ sync_token: '2026-09-01T00:00:00.000Z' });
        assert.deepEqual(r.changed.customers.map((c) => c.id), [103]);
        assert.deepEqual(r.deleted.customers, []);
    });
});

describe('C1 · bt.saleman.create_customer tự thêm dòng gán source="created"', () => {
    function makeSaleman(fx) {
        const models = {
            'res.setting': { readInt: async (id, def) => def, readStr: async (id) => (id === 'bt.saleman.segments' ? JSON.stringify({ N2: ['G'] }) : null) },
            'wh.customer': { first: async () => null, findById: async (id) => ({ id, code: 'KH1850', name: 'KH' }), write: async (a) => Object.assign({ id: 1850 }, a, { code: 'KH1850' }) },
            'sale.customer.group': { first: async () => ({ id: 2, code: 'G' }), search: async () => [{ id: 2, code: 'G' }], columns: ['id', 'code'], tableName: 'sale_customer_group' },
            'sale.customer.group.member': { search: async () => [], write: async (a) => a, remove: async () => 1 },
            'res.address': { find_or_create: async () => ({ id: 99 }) },
            'rt.customer.ext': { first: async () => null, upsert_by_customer: async (c, f) => Object.assign({ id: 1, customer: c }, f) },
        };
        if (!fx.noAssignModel) models['rt.customer.saleman'] = { assign: async (a) => { fx._assign = a; if (fx.assignThrows) throw new Error('db down'); return { added: 1 }; } };
        const db = { pool: {}, app: { logger: { warn(...a) { (fx._w = fx._w || []).push(a); }, debug() {}, info() {}, error() {} } }, getModel: (n) => { if (!models[n]) throw new Error('no ' + n); return models[n]; } };
        const m = new BtnetSaleman(db);
        m.context = { user: { id: 7, username: 'sale7' } };
        return m;
    }
    const ARG = { name: 'KH', contact_number: '0979', ward_id: 1, address_raw: 'X', contact_name: 'A', segment: 'N2' };
    it('tạo KH → assign({saleman, customers:[id], source:"created"})', async () => {
        const fx = {};
        const m = makeSaleman(fx);
        const r = await m.create_customer(ARG);
        assert.equal(r.id, 1850);
        assert.deepEqual(fx._assign, { saleman: 7, customers: [1850], source: 'created', assigned_by: 7 });
    });
    it('ghi dòng gán lỗi / thiếu model → KH vẫn tạo, chỉ cảnh báo', async () => {
        const a = {}; a.assignThrows = true;
        assert.equal((await makeSaleman(a).create_customer(ARG)).id, 1850);
        assert.ok(a._w.length >= 1);
        const b = { noAssignModel: true };
        assert.equal((await makeSaleman(b).create_customer(ARG)).id, 1850);
    });
});
