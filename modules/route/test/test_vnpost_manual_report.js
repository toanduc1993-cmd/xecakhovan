const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { buildVnpostStockCheckRows, summarizeVnpostStockCheck, VNPOST_STOCK_CHECK_COLUMNS, sourceLabel } = require('../lib/vnpost_stock_report');

/** 73A Việc 3 — báo cáo kiểm tồn: cột Nguồn, lọc chỉ dòng ngoài danh sách, manual = +counted. */
const visits = [{ id: 1, customer: 10, saleman_name: 'Sale A', customer_code: 'V1', customer_name: 'Bưu cục 1', checkin_at: '2026-09-08T02:00:00Z' }];
const items = [
    { source: 'system', sku: '0512B', name: 'SP 1', unit: 'Chai', system_qty: 7, counted_qty: 5, diff: -2, note: '' },
    { sku: '0311B', name: 'SP 2', unit: 'Chai', system_qty: 3, counted_qty: null, diff: null, note: '' }, // payload cũ: không source
    { source: 'manual', sku: null, name: 'Kẹo lạ', unit: 'Gói', system_qty: null, counted_qty: 3, diff: null, note: 'gõ tay', catalog_pick: false },
    { source: 'manual', sku: 'BOTCANH02', name: 'Bột canh', unit: 'Gói', system_qty: null, counted_qty: 0, diff: null, note: '', catalog_pick: true },
];
const ctx = () => ({
    stepsByVisit: { 1: { kind: 'vnpost', counted_at: '2026-09-08T02:30:00Z', items } },
    extByCustomer: { 10: { external_code: '100001' } },
});

describe('báo cáo — cột Nguồn + manual', () => {
    it('cột thứ 8 là Nguồn; nhãn Hệ thống / Ngoài DS · gõ tay / Ngoài DS · danh mục; manual: Tồn HT trống, Chênh lệch "+3", 0 → 0', () => {
        assert.equal(VNPOST_STOCK_CHECK_COLUMNS[7], 'Nguồn');
        assert.equal(VNPOST_STOCK_CHECK_COLUMNS.length, 13);
        const rows = buildVnpostStockCheckRows(visits, ctx(), {});
        assert.deepEqual(rows.map((r) => r['Nguồn']), ['Hệ thống', 'Hệ thống', 'Ngoài DS · gõ tay', 'Ngoài DS · danh mục']);
        assert.deepEqual(rows.map((r) => r['Tồn hệ thống (lúc kiểm)']), [7, 3, '', '']);
        assert.deepEqual(rows.map((r) => r['Chênh lệch']), [-2, '', '+3', 0]);
        assert.deepEqual(rows.map((r) => r['Đếm thực tế']), [5, '', 3, 0]);
        assert.deepEqual(rows.map((r) => r._manual), [false, false, true, true]);
        assert.equal(rows[2]._uncounted, false);
        assert.deepEqual(Object.keys(rows[0]).filter((k) => !k.startsWith('_') && k !== 'visit' && k !== 'customer'), VNPOST_STOCK_CHECK_COLUMNS);
        assert.equal(sourceLabel({}), 'Hệ thống');
    });
    it('only_manual → chỉ dòng ngoài DS; only_diff gồm manual >0 (thừa); only_uncounted KHÔNG tính manual; tổng manual_lines + diff_plus cộng manual', () => {
        const man = buildVnpostStockCheckRows(visits, ctx(), { only_manual: true });
        assert.deepEqual(man.map((r) => r['Tên SP']), ['Kẹo lạ', 'Bột canh']);
        const diff = buildVnpostStockCheckRows(visits, ctx(), { only_diff: true });
        assert.deepEqual(diff.map((r) => r['Tên SP']), ['SP 1', 'Kẹo lạ']);
        const un = buildVnpostStockCheckRows(visits, ctx(), { only_uncounted: true });
        assert.deepEqual(un.map((r) => r['Tên SP']), ['SP 2']);
        assert.deepEqual(summarizeVnpostStockCheck(buildVnpostStockCheckRows(visits, ctx(), {})),
            { outlets: 1, lines: 4, diff_lines: 2, uncounted: 1, manual_lines: 2, diff_plus: 3, diff_minus: -2 });
        assert.deepEqual(buildVnpostStockCheckRows(visits, ctx(), { only_manual: true, only_diff: true }).map((r) => r['Tên SP']), ['Kẹo lạ']);
    });
});
