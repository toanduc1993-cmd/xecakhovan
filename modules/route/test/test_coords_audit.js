const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { customerCoords } = require('../lib/points');
const RtCustomerExt = require('../models/rt.customer.ext');

const logger = { info() {}, debug() {}, warn() {}, error() {} };
function baseDb(models = {}) {
    return {
        pool: {}, app: { logger, getContext: () => ({}) },
        getModel: (n) => { if (!models[n]) throw new Error('no ' + n); const mm = models[n]; if (!mm.columns) mm.columns = []; if (!mm.tableName) mm.tableName = n.replace(/\./g, '_'); return mm; },
    };
}
function makeExt(models) {
    const m = new RtCustomerExt(baseDb(models));
    m.context = { user: { id: 7, username: 'admin' } };
    return m;
}

/* ===================== coords_untrusted — helper KHÔNG fallback ===================== */

describe('rà soát toạ độ · customerCoords với cờ coords_untrusted', () => {
    it('untrusted + CHƯA có ext coords → null, KHÔNG fallback address (toạ độ dùng chung = sai)', () => {
        const r = customerCoords({ address_lat: 21, address_lng: 105 }, { lat: null, lng: null, coords_untrusted: true });
        assert.deepEqual(r, { lat: null, lng: null, source: null });
    });
    it('untrusted nhưng ĐÃ có ext coords (sale đã đi lấy) → dùng ext bình thường', () => {
        const r = customerCoords({ address_lat: 21, address_lng: 105 }, { lat: 10.7, lng: 106.6, coords_source: 'sale_gps', coords_untrusted: true });
        assert.deepEqual(r, { lat: 10.7, lng: 106.6, source: 'sale_gps' });
    });
    it('không untrusted → fallback address như cũ', () => {
        const r = customerCoords({ address_lat: 21, address_lng: 105 }, { lat: null, lng: null, coords_untrusted: false });
        assert.deepEqual(r, { lat: 21, lng: 105, source: 'address' });
    });
});

describe('rà soát toạ độ · overlay_coords xoá toạ độ address khi untrusted', () => {
    it('KH untrusted không ext coords → address_lat/lng + lat/lng bị xoá (App thấy "chưa có toạ độ")', async () => {
        const m = makeExt({});
        m.search = async () => [{ customer: 5, lat: null, lng: null, coords_untrusted: true }];
        const rows = [{ id: 5, address_lat: 21, address_lng: 105, lat: 20, lng: 100 }];
        await m.overlay_coords(rows);
        assert.equal(rows[0].address_lat, null);
        assert.equal(rows[0].address_lng, null);
        assert.equal(rows[0].lat, null);
        assert.equal(rows[0].lng, null);
    });
});

/* ===================== coords_audit ===================== */

function auditPool(fx) {
    return {
        query: async (q) => {
            const text = typeof q === 'string' ? q : q.text;
            if (/HAVING COUNT/.test(text)) return { rows: fx.sharedGroups || [] };
            if (/FILTER/.test(text)) return { rows: [fx.summary || {}] };
            throw new Error('unexpected query: ' + text.slice(0, 60));
        },
    };
}

describe('rà soát toạ độ · rt.customer.ext.coords_audit', () => {
    it('trả summary + in_route + shared_groups đúng shape; quyền VIEW', async () => {
        const m = makeExt({});
        m.pool = auditPool({
            summary: {
                tong_kh: 10, thieu_toa_do: 3, toa_do_nghi_sai: 4, toa_do_dang_tin: 3, da_lay_boi_sale: 1,
                ir_tong_kh: 6, ir_thieu: 2, ir_nghi_sai: 3, ir_dang_tin: 1, ir_sale: 1,
            },
            sharedGroups: [{ address_id: 900, ward: 'Mễ Trì', line1: '', lat: 21, lng: 105, so_kh: 4, customers: [{ id: 1, code: 'K1', name: 'A' }] }],
        });
        const r = await m.coords_audit();
        assert.deepEqual(r.summary, { tong_kh: 10, thieu_toa_do: 3, toa_do_nghi_sai: 4, toa_do_dang_tin: 3, da_lay_boi_sale: 1 });
        assert.deepEqual(r.in_route, { tong_kh: 6, thieu_toa_do: 2, toa_do_nghi_sai: 3, toa_do_dang_tin: 1, da_lay_boi_sale: 1 });
        assert.equal(r.shared_groups[0].so_kh, 4);
        assert.equal(r.shared_groups[0].customers[0].code, 'K1');
        const auth = require('../auth');
        assert.equal(m.permissions().coords_audit, auth.VIEW);
    });
});

/* ===================== coords_cleanup ===================== */

function cleanupExt(fx) {
    const spy = { writes: [], addrWrites: [], queries: [] };
    const m = makeExt({
        'res.address': { write: async (a) => { spy.addrWrites.push(a); return a; } },
        'sys.log': { write: async () => ({}) },
    });
    m.pool = {
        query: async (q) => {
            const text = typeof q === 'string' ? q : q.text;
            spy.queries.push(text);
            if (/s\.n = 1/.test(text)) return { rows: fx.copyRows || [] };
            if (/s\.n > 1/.test(text)) return { rows: fx.markRows || [] };
            if (/COUNT/.test(text)) return { rows: [{ n: String(fx.total != null ? fx.total : 0) }] };
            throw new Error('unexpected query: ' + text.slice(0, 60));
        },
    };
    // ext hiện có (để upsert đúng id) — theo customer
    m.search = async () => fx.existingExt || [];
    m.write = async (a) => { spy.writes.push(a); return Object.assign({ id: 1 }, a); };
    m._spy = spy;
    return m;
}

describe('rà soát toạ độ · rt.customer.ext.coords_cleanup', () => {
    const copyRows = [{ id: 5, code: 'K5', name: 'A', lat: 21.1, lng: 105.1 }];
    const markRows = [{ id: 6, code: 'K6', name: 'B' }, { id: 7, code: 'K7', name: 'C' }];

    it('dryRun → KHÔNG ghi gì, trả đủ số + preview', async () => {
        const m = cleanupExt({ copyRows, markRows, total: 10 });
        const r = await m.coords_cleanup({ dryRun: true });
        assert.equal(r.dryRun, true);
        assert.equal(r.se_chep_toa_do, 1);
        assert.equal(r.se_danh_dau_can_lay_lai, 2);
        assert.equal(r.khong_doi, 7);
        assert.ok(Array.isArray(r.preview) && r.preview.length === 3);
        assert.equal(m._spy.writes.length, 0);       // KHÔNG ghi ext
        assert.equal(m._spy.addrWrites.length, 0);   // KHÔNG đụng res_address
    });

    it('chạy thật: địa chỉ riêng → chép sang ext (address_migrated); dùng chung → coords_untrusted, KHÔNG có toạ độ', async () => {
        const m = cleanupExt({ copyRows, markRows, total: 10, existingExt: [{ id: 44, customer: 6 }] });
        const r = await m.coords_cleanup({});
        assert.equal(r.da_chep_toa_do, 1);
        assert.equal(r.da_danh_dau_can_lay_lai, 2);
        // chép: KH 5
        const copy = m._spy.writes.find((w) => w.customer === 5);
        assert.equal(copy.lat, 21.1);
        assert.equal(copy.lng, 105.1);
        assert.equal(copy.coords_source, 'address_migrated');
        assert.equal(copy.coords_untrusted, false);
        // đánh dấu: KH 6 (ext có sẵn id 44 → upsert đúng bản ghi), KH 7 (tạo mới)
        const mark6 = m._spy.writes.find((w) => w.customer === 6);
        assert.equal(mark6.id, 44);
        assert.equal(mark6.coords_untrusted, true);
        assert.ok(!('lat' in mark6), 'đánh dấu KHÔNG được bịa toạ độ');
        const mark7 = m._spy.writes.find((w) => w.customer === 7);
        assert.equal(mark7.coords_untrusted, true);
        // res_address TUYỆT ĐỐI không bị ghi
        assert.equal(m._spy.addrWrites.length, 0);
    });

    it('idempotent: SQL ứng viên tự loại KH đã xử lý (ext đã có toạ độ / đã untrusted) → lần 2 rỗng', async () => {
        const m = cleanupExt({ copyRows: [], markRows: [], total: 10 });
        const r = await m.coords_cleanup({});
        assert.equal(r.da_chep_toa_do, 0);
        assert.equal(r.da_danh_dau_can_lay_lai, 0);
        assert.equal(m._spy.writes.length, 0);
        // điều kiện idempotent nằm ngay trong SQL ứng viên
        const copySql = m._spy.queries.find((t) => /s\.n = 1/.test(t));
        assert.match(copySql, /e\.lat IS NULL OR e\.lng IS NULL/);
        const markSql = m._spy.queries.find((t) => /s\.n > 1/.test(t));
        assert.match(markSql, /NOT COALESCE\(e\.coords_untrusted, false\)/);
    });

    it('quyền MANAGE', () => {
        const m = makeExt({});
        const auth = require('../auth');
        assert.equal(m.permissions().coords_cleanup, auth.MANAGE);
    });
});

/* ===================== coords_todo ===================== */

describe('rà soát toạ độ · rt.customer.ext.coords_todo', () => {
    it('trả KH trong tuyến thiếu/không đáng tin + tuyến + NV; quyền VIEW', async () => {
        const m = makeExt({});
        m.pool = {
            query: async (q) => {
                const text = typeof q === 'string' ? q : q.text;
                assert.match(text, /rt_route_line/);
                assert.match(text, /ly_do/);
                return { rows: [{ id: 5, code: 'K5', name: 'A', ly_do: 'Chưa có toạ độ', tuyen: 'T01', nhan_vien: 'CVKD Bình' }] };
            },
        };
        const r = await m.coords_todo();
        assert.equal(r.rows[0].tuyen, 'T01');
        assert.equal(r.rows[0].nhan_vien, 'CVKD Bình');
        const auth = require('../auth');
        assert.equal(m.permissions().coords_todo, auth.VIEW);
    });
});

/* ===================== sale/admin cập nhật → tự xoá cờ untrusted ===================== */

describe('rà soát toạ độ · cập nhật toạ độ thật → coords_untrusted tự về false', () => {
    it('rt.mobile.update_customer_coords ghi kèm coords_untrusted=false', async () => {
        const RtMobile = require('../models/rt.mobile');
        const spy = { writes: [] };
        const models = {
            'rt.customer.ext': {
                first: async () => ({ id: 4, customer: 5, lat: null, lng: null, coords_untrusted: true }),
                upsert_by_customer: async (customer, fields) => { const d = Object.assign({ id: 4 }, fields, { customer }); spy.writes.push(d); return d; },
            },
            'rt.route.assignment': { search: async () => [{ saleman: 7, route: 10, from_date: null, to_date: null }] },
            'rt.route.line': { first: async () => ({ id: 1, route: 10, customer: 5, active: true }) },
            'rt.visit': { first: async () => ({ id: 9 }) },
            'res.setting': { readInt: async (k, d) => d },
            'wh.customer': { search: async () => [{ id: 5 }] },
            'sys.log': { write: async () => ({}) },
        };
        const m = new RtMobile(baseDb(models));
        m.context = { user: { id: 7, username: 'cvkd1' } };
        const r = await m.update_customer_coords({ client_uuid: 'u9', customer: 5, lat: 21, lng: 105, accuracy_m: 10 });
        assert.equal(r.ok, true);
        assert.equal(spy.writes[0].coords_untrusted, false);
    });
    it('rt.customer.ext.set_coords (admin) ghi kèm coords_untrusted=false', async () => {
        const m = makeExt({ 'sys.log': { write: async () => ({}) } });
        m.first = async () => ({ id: 4, customer: 5, coords_untrusted: true });
        const writes = [];
        m.write = async (a) => { writes.push(a); return a; };
        await m.set_coords({ customer: 5, lat: 21, lng: 105 });
        assert.equal(writes[0].coords_untrusted, false);
    });
});
