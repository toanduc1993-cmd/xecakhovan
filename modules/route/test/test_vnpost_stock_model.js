const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const RtVnpostStock = require('../models/rt.vnpost.stock');
const RtVnpostStockSyncLog = require('../models/rt.vnpost.stock.sync.log');
const { item, outlet } = require('./mock/btcom26');

/** C3 Việc 2 — bảng rt_vnpost_stock: upsert idempotent theo (external_code, sku), qty âm/0, purge + tombstone. */
const logger = { info() {}, debug() {}, warn() {}, error() {} };
function baseDb(models = {}, pool) {
    return {
        pool: pool || {}, app: { logger, getContext: () => ({}) }, log: async () => {}, publish: () => {},
        getModel: (n) => { if (!models[n]) throw new Error('no ' + n); const mm = models[n]; if (!mm.columns) mm.columns = []; if (!mm.tableName) mm.tableName = n.replace(/\./g, '_'); return mm; },
    };
}

describe('C3 · rt.vnpost.stock.rowFrom — ánh xạ item btcom26 → dòng', () => {
    it('qty âm giữ âm + has_shortage; qty null → 0; null-able giữ null; as_of/last_changed_at parse ISO +07:00', () => {
        const o = outlet('448710', [item({ sku: 'A', qty: -3 })], { outlet_type: null });
        const r = RtVnpostStock.rowFrom(o, o.items[0], { synced_at: new Date('2026-09-07T01:00:00Z'), as_of: '2026-09-07T09:56:26+07:00' });
        assert.equal(r.external_code, '448710');
        assert.equal(r.sku, 'A');
        assert.equal(r.qty, -3);
        assert.equal(r.has_shortage, true);
        assert.equal(r.outlet_type, null);
        assert.equal(r.items_per_box, 12);
        assert.equal(r.as_of.toISOString(), '2026-09-07T02:56:26.000Z');
        assert.equal(r.last_changed_at.toISOString(), '2026-08-15T05:15:25.000Z');
        const z = RtVnpostStock.rowFrom(outlet('1', [item({ qty: null, barcode: null, category_l1: null })]), { sku: 'B', qty: null }, { synced_at: new Date(), as_of: null });
        assert.equal(z.qty, 0);
        assert.equal(z.as_of, null);
        assert.equal(z.name, null);
    });
});

describe('C3 · upsert_rows — 1 câu INSERT … ON CONFLICT (external_code, sku) cho cả lô', () => {
    function make() {
        const sql = [];
        const m = new RtVnpostStock(baseDb({}, { query: async (q) => { sql.push(q); return { rowCount: (q.text.match(/\(\$/g) || []).length }; } }));
        m.context = { user: { id: 1 } };
        return { m, sql };
    }
    it('2 dòng → 1 câu SQL, 18 cột, ON CONFLICT DO UPDATE; updated_at chỉ nhảy khi cột nghiệp vụ đổi; rỗng → 0 câu', async () => {
        const { m, sql } = make();
        const rows = [outlet('1', [item({ sku: 'A', qty: 1 }), item({ sku: 'B', qty: 0 })])].flatMap((o) => o.items.map((it) => RtVnpostStock.rowFrom(o, it, { synced_at: new Date(), as_of: null })));
        const n = await m.upsert_rows(rows);
        assert.equal(n, 2);
        assert.equal(sql.length, 1);
        assert.match(sql[0].text, /INSERT INTO rt_vnpost_stock \(external_code, sku, /);
        assert.match(sql[0].text, /ON CONFLICT \(external_code, sku\) DO UPDATE SET/);
        assert.match(sql[0].text, /qty = EXCLUDED\.qty/);
        assert.match(sql[0].text, /updated_at = CASE WHEN \(rt_vnpost_stock\.outlet_name, .*\) IS DISTINCT FROM \(EXCLUDED\.outlet_name, .*\) THEN NOW\(\) ELSE rt_vnpost_stock\.updated_at END/);
        assert.ok(!/rt_vnpost_stock\.synced_at,/.test(sql[0].text.split('IS DISTINCT')[0].split('CASE WHEN')[1] || ''), 'synced_at không nằm trong so sánh đổi');
        assert.equal(sql[0].values.length, 18 * 2);
        assert.equal(sql[0].values[9], 1);  // qty dòng 1
        assert.equal(sql[0].values[18 + 9], 0); // qty=0 vẫn ghi 0
        assert.equal(await m.upsert_rows([]), 0);
        assert.equal(sql.length, 1);
    });
    it('> 500 dòng → chia lô 500', async () => {
        const { m, sql } = make();
        const rows = Array.from({ length: 1001 }, (_, i) => RtVnpostStock.rowFrom(outlet('1', []), { sku: 'S' + i, qty: i }, { synced_at: new Date() }));
        await m.upsert_rows(rows);
        assert.equal(sql.length, 3);
    });
});

describe('C3 · purge_missing / scope_codes / by_customer', () => {
    it('purge_missing: 1 INSERT…SELECT tombstone (ref_key=external_code) + 1 DELETE theo lô mã; purge_stale thêm synced_at < mốc', async () => {
        const sql = [];
        const m = new RtVnpostStock(baseDb({}, { query: async (q) => { sql.push(q); return { rowCount: /^DELETE/.test(q.text) ? 2 : 0 }; } }));
        m.context = { user: { id: 1 } };
        const n = await m.purge_missing(['1', '2', '3'], ['1']);
        assert.equal(n, 2);
        assert.equal(sql.length, 2);
        assert.match(sql[0].text, /INSERT INTO rt_tombstone \(model, ref_id, ref_key, at, created_at, updated_at\)\s+SELECT 'rt.vnpost.stock', id, external_code/);
        assert.deepEqual(sql[0].values[0], ['2', '3']);
        assert.match(sql[1].text, /^DELETE FROM rt_vnpost_stock WHERE external_code = ANY\(\$1\)$/);
        assert.equal(await m.purge_missing(['1'], ['1']), 0);
        const before = new Date('2026-09-07T01:00:00Z');
        await m.purge_stale(['1', '1'], before);
        assert.match(sql[sql.length - 1].text, /AND synced_at < \$3$/);
        assert.deepEqual(sql[sql.length - 1].values[0], ['1']);
        assert.equal(sql[sql.length - 1].values[2], before);
        // > 1000 mã → chia lô
        sql.length = 0;
        await m.purge_missing(Array.from({ length: 1500 }, (_, i) => String(i)), []);
        assert.equal(sql.length, 4);
    });
    it('scope_codes: chỉ vnpost đang hoạt động có external_code, khử trùng', async () => {
        let dom = null;
        const m = new RtVnpostStock(baseDb({ 'rt.customer.ext': { search: async (d) => { dom = d; return [{ customer: 1, external_code: '448710' }, { customer: 2, external_code: ' 448710 ' }, { customer: 3, external_code: null }]; } } }));
        const codes = await m.scope_codes();
        assert.deepEqual(codes, ['448710']);
        assert.deepEqual(dom, [['pos_type', '=', 'vnpost'], ['status', '<>', 'inactive'], ['external_code', '<>', null]]);
    });
    it('by_customer: KH không phải vnpost → rows rỗng; vnpost → dòng theo external_code + synced_at mới nhất', async () => {
        const m = new RtVnpostStock(baseDb({ 'rt.customer.ext': { first: async () => ({ pos_type: 'vnpost', external_code: '448710' }) } }));
        m.search = async (d) => { assert.deepEqual(d, [['external_code', '=', '448710']]); return [{ sku: 'A', qty: -1, synced_at: new Date('2026-09-07T01:00:00Z') }, { sku: 'B', qty: 2, synced_at: new Date('2026-09-07T02:00:00Z') }]; };
        const r = await m.by_customer({ customer: 5 });
        assert.equal(r.rows.length, 2);
        assert.equal(r.synced_at.toISOString(), '2026-09-07T02:00:00.000Z');
        const b = new RtVnpostStock(baseDb({ 'rt.customer.ext': { first: async () => ({ pos_type: 'btnet' }) } }));
        assert.deepEqual(await b.by_customer({ customer: 5 }), { customer: 5, external_code: null, synced_at: null, rows: [] });
    });
    it('sync log: errors object → stringify JSONB', async () => {
        const L = new RtVnpostStockSyncLog(baseDb({}));
        let got = null; L._write = async (a) => { got = a; return a; };
        // super.write của core gọi _write; mô phỏng bằng override write chain
        Object.getPrototypeOf(Object.getPrototypeOf(L)).write = async function (a) { return this._write(a); };
        await L.write({ mode: 'full', status: 'error', started_at: new Date(), errors: [{ page: 2, message: 'x' }] });
        assert.equal(typeof got.errors, 'string');
        assert.deepEqual(JSON.parse(got.errors), [{ page: 2, message: 'x' }]);
    });
});
