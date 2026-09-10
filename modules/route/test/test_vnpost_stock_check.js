const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { normalizeVnpostStockCheck } = require('../lib/visit');
const { buildVnpostStockCheckRows, summarizeVnpostStockCheck, VNPOST_STOCK_CHECK_COLUMNS } = require('../lib/vnpost_stock_report');
const RtVisit = require('../models/rt.visit');
const RtReport = require('../models/rt.report');
const ctrl = require('../controller');

/** C3 Việc 5 — payload kiểm tồn VNPOST (snapshot system_qty) + báo cáo Kiểm tồn VNPOST. */
const logger = { info() {}, debug() {}, warn() {}, error() {} };
function baseDb(models = {}) {
    return {
        pool: {}, app: { logger, getContext: () => ({}) },
        getModel: (n) => { if (!models[n]) throw new Error('no model ' + n); const mm = models[n]; if (!mm.columns) mm.columns = []; if (!mm.tableName) mm.tableName = n.replace(/\./g, '_'); return mm; },
    };
}
const PAYLOAD = { kind: 'vnpost', counted_at: '2026-09-07T09:30:00+07:00', system_as_of: '2026-09-07T08:10:00+07:00', items: [
    { sku: '0512B', name: 'SP 1', unit: 'Chai', system_qty: 7, counted_qty: 5, note: '' },
    { sku: '0311B', name: 'SP 2', unit: 'Chai', system_qty: '3', counted_qty: null },
    { sku: 'NEW', name: 'SP lạ btcom26', unit: 'Gói', system_qty: 0, counted_qty: 2, note: 'hàng mới' },
] };

describe('5A · normalizeVnpostStockCheck — snapshot, diff BE tính lại, validate nhẹ', () => {
    it('diff = counted − system; chưa đếm → counted null + diff null; số dạng chuỗi ép số; SKU lạ KHÔNG từ chối', () => {
        const p = normalizeVnpostStockCheck(PAYLOAD);
        assert.equal(p.kind, 'vnpost');
        assert.deepEqual(p.items[0], { source: 'system', sku: '0512B', name: 'SP 1', unit: 'Chai', system_qty: 7, counted_qty: 5, diff: -2, note: '' });
        assert.deepEqual(p.items[1], { source: 'system', sku: '0311B', name: 'SP 2', unit: 'Chai', system_qty: 3, counted_qty: null, diff: null, note: '' });
        assert.equal(p.items[2].diff, 2);
        assert.equal(p.counted_at, '2026-09-07T09:30:00+07:00');
    });
    it('App gửi diff sai → BE ghi đè bằng counted − system (nhất quán)', () => {
        const p = normalizeVnpostStockCheck({ kind: 'vnpost', items: [{ sku: 'A', system_qty: 10, counted_qty: 4, diff: 99 }] });
        assert.equal(p.items[0].diff, -6);
    });
    it('items không phải mảng / số rác → lỗi rõ; payload BTNET (không kind) giữ nguyên', () => {
        assert.throws(() => normalizeVnpostStockCheck({ kind: 'vnpost', items: 'x' }), /items phải là mảng/);
        assert.throws(() => normalizeVnpostStockCheck({ kind: 'vnpost', items: [{ sku: 'A', counted_qty: 'abc' }] }), /counted_qty dòng 1 không phải số/);
        const bt = { items: [{ product: 5, qty: 2, unit: 1 }] };
        assert.deepEqual(normalizeVnpostStockCheck(bt), bt);
        assert.deepEqual(normalizeVnpostStockCheck('{"kind":"vnpost","items":[]}').items, []); // chuỗi JSON → parse
    });
    it('rt.visit.save_step(stock_check) ghi payload đã chuẩn hoá (JSON string), bước khác không đụng', async () => {
        const writes = [];
        const m = new RtVisit(baseDb({ 'rt.visit.step': { first: async () => null, write: async (a) => { writes.push(a); return a; } } }));
        m.context = { user: { id: 7 } };
        await m.save_step({ visit: 1, step: 'stock_check', payload: PAYLOAD });
        const saved = JSON.parse(writes[0].payload);
        assert.equal(saved.items[0].diff, -2);
        assert.equal(saved.items[0].system_qty, 7); // snapshot giữ nguyên số App gửi
        await m.save_step({ visit: 1, step: 'note', payload: { text: 'x' } });
        assert.deepEqual(JSON.parse(writes[1].payload), { text: 'x' });
        await assert.rejects(() => m.save_step({ visit: 1, step: 'stock_check', payload: { kind: 'vnpost', items: 'x' } }), /items phải là mảng/);
    });
});

describe('5B · buildVnpostStockCheckRows + summarize — cột, lọc chênh lệch/chưa đếm, tổng', () => {
    const visits = [
        { id: 1, customer: 11, saleman_name: 'Bảy', customer_code: 'V1', customer_name: 'BĐ xã A', checkin_at: '2026-09-07T01:00:00Z', checkout_at: '2026-09-07T01:40:00Z' },
        { id: 2, customer: 12, saleman_name: 'Tám', customer_code: 'K1', customer_name: 'Tạp hoá', checkin_at: '2026-09-07T02:00:00Z' }, // BTNET → không có payload vnpost
        { id: 3, customer: 13, saleman_name: 'Bảy', customer_code: 'V2', customer_name: 'BĐ xã B', checkin_at: '2026-09-07T03:00:00Z' },
    ];
    const ctx = {
        stepsByVisit: { 1: normalizeVnpostStockCheck(PAYLOAD), 2: { items: [{ product: 1 }] }, 3: normalizeVnpostStockCheck({ kind: 'vnpost', items: [{ sku: 'X', system_qty: 4, counted_qty: 4 }] }) },
        extByCustomer: { 11: { external_code: '448710' }, 13: { external_code: '234020' } },
    };
    it('1 dòng/SKU, 12 cột đúng thứ tự, KH btnet bị bỏ, giờ kiểm theo +07', () => {
        const rows = buildVnpostStockCheckRows(visits, ctx, {});
        assert.equal(rows.length, 4);
        for (const c of VNPOST_STOCK_CHECK_COLUMNS) assert.ok(c in rows[0], 'thiếu cột ' + c);
        assert.equal(rows[0]['Mã điểm VNPOST'], '448710');
        assert.equal(rows[0]['Tên điểm'], 'BĐ xã A');
        assert.equal(rows[0]['Ngày'], '07/09/2026');
        assert.equal(rows[0]['Giờ kiểm'], '09:30'); // counted_at +07
        assert.equal(rows[0]['Tồn hệ thống (lúc kiểm)'], 7);
        assert.equal(rows[0]['Đếm thực tế'], 5);
        assert.equal(rows[0]['Chênh lệch'], -2);
        assert.equal(rows[1]['Đếm thực tế'], ''); // chưa đếm
        assert.equal(rows[1]['Chênh lệch'], '');
        assert.equal(rows[3]['Giờ kiểm'], '10:00'); // không counted_at → checkin_at
    });
    it('only_diff → chỉ dòng lệch ≠ 0; only_uncounted → chỉ dòng chưa đếm; tổng đúng', () => {
        const all = buildVnpostStockCheckRows(visits, ctx, {});
        assert.deepEqual(summarizeVnpostStockCheck(all), { outlets: 2, lines: 4, diff_lines: 2, uncounted: 1, manual_lines: 0, diff_plus: 2, diff_minus: -2 });
        const diff = buildVnpostStockCheckRows(visits, ctx, { only_diff: true });
        assert.deepEqual(diff.map((r) => r.SKU), ['0512B', 'NEW']);
        const un = buildVnpostStockCheckRows(visits, ctx, { only_uncounted: true });
        assert.deepEqual(un.map((r) => r.SKU), ['0311B']);
    });
});

describe('5B · rt.report.vnpost_stock_check — 3 truy vấn gộp, snapshot không phụ thuộc bảng tồn', () => {
    function makeReport(fx) {
        const calls = { visit: 0, step: 0, ext: 0, stock: 0 };
        const m = new RtReport(baseDb({
            'rt.visit': { search: async (d) => { calls.visit += 1; fx._visitDom = d; return fx.visits || []; } },
            'rt.visit.step': { search: async () => { calls.step += 1; return fx.steps || []; } },
            'rt.customer.ext': { search: async () => { calls.ext += 1; return fx.exts || []; } },
            'rt.vnpost.stock': { search: async () => { calls.stock += 1; return [{ qty: 999 }]; } },
        }));
        m.context = { user: { id: 1 } };
        m._calls = calls; m._fx = fx;
        return m;
    }
    it('trả rows/totals/columns; payload chuỗi JSON parse được; bảng tồn đổi (999) KHÔNG ảnh hưởng số hệ thống lúc kiểm', async () => {
        const m = makeReport({
            visits: [{ id: 1, customer: 11, saleman_name: 'Bảy', customer_code: 'V1', customer_name: 'BĐ A', checkin_at: '2026-09-07T01:00:00Z' }],
            steps: [{ visit: 1, step: 'stock_check', payload: JSON.stringify(normalizeVnpostStockCheck(PAYLOAD)) }],
            exts: [{ customer: 11, external_code: '448710', pos_type: 'vnpost' }],
        });
        const r = await m.vnpost_stock_check({ from: '2026-09-01', to: '2026-09-30', saleman: '7', only_diff: true });
        assert.equal(r.rows.length, 2);
        assert.equal(r.rows[0]['Tồn hệ thống (lúc kiểm)'], 7); // snapshot, không đọc rt.vnpost.stock
        assert.equal(m._calls.stock, 0);
        assert.deepEqual([m._calls.visit, m._calls.step, m._calls.ext], [1, 1, 1]);
        assert.equal(r.totals.diff_lines, 2);
        assert.deepEqual(r.columns, VNPOST_STOCK_CHECK_COLUMNS);
        assert.ok(JSON.stringify(m._fx._visitDom).includes('"saleman","=",7'));
    });
    it('không có visit trong kỳ → rows rỗng, totals 0, không truy vấn step/ext', async () => {
        const m = makeReport({ visits: [] });
        const r = await m.vnpost_stock_check({});
        assert.deepEqual(r.rows, []);
        assert.equal(r.totals.lines, 0);
        assert.deepEqual([m._calls.step, m._calls.ext], [0, 0]);
    });
    it('controller.export_vnpost_stock_check → print_table_to_res với đúng cột + rows (khớp màn)', async () => {
        let printed = null;
        const models = {
            'rt.report': { vnpost_stock_check: async (f) => { printed = { f }; return { rows: [{ a: 1 }], columns: VNPOST_STOCK_CHECK_COLUMNS, totals: {} }; } },
            'res.printable': { print_table_to_res: (res, model, data, opts) => { printed.model = model; printed.data = data; printed.opts = opts; } },
        };
        const req = { required: () => {}, query: { from: '2026-09-01', to: '2026-09-30', only_diff: '1' }, db: { getModel: (n) => models[n] } };
        await ctrl.export_vnpost_stock_check(req, {}, (e) => { throw e; });
        assert.equal(printed.f.only_diff, true);
        assert.equal(printed.f.only_uncounted, false);
        assert.deepEqual(printed.model.columns, VNPOST_STOCK_CHECK_COLUMNS);
        assert.equal(printed.opts.format, 'xlsx');
        assert.match(printed.opts.filename, /^bao-cao-kiem-ton-vnpost-/);
    });
});
