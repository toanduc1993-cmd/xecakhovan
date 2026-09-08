const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { normalizeVnpostStockCheck } = require('../lib/visit');

/** 73A Việc 2 — payload kiểm tồn VNPOST nhận dòng NGOÀI danh sách (source manual, catalog_pick). */
const sys = (o) => Object.assign({ sku: '0512B', name: 'SP 1', unit: 'Chai', system_qty: 7, counted_qty: 5 }, o);

describe('normalizeVnpostStockCheck — dòng manual', () => {
    it('payload cũ (không source) → items như trước + source system, warnings []', () => {
        const p = normalizeVnpostStockCheck({ kind: 'vnpost', items: [sys({}), sys({ sku: '0311B', name: 'SP 2', system_qty: 3, counted_qty: null })] });
        assert.deepEqual(p.items.map((x) => [x.source, x.sku, x.diff]), [['system', '0512B', -2], ['system', '0311B', null]]);
        assert.deepEqual(p.warnings, []);
        assert.ok(!('catalog_pick' in p.items[0]));
    });
    it('manual gõ tay: sku null, system_qty LUÔN null (dù App gửi), diff null, catalog_pick false; manual chọn danh mục: catalog_pick true', () => {
        const p = normalizeVnpostStockCheck({ kind: 'vnpost', items: [
            { source: 'manual', name: ' Kẹo lạ ', unit: 'Gói', counted_qty: '3', system_qty: 99, note: 'hàng mới' },
            { source: 'manual', sku: 'BOTCANH02', name: 'Bột canh i-ốt 400g', counted_qty: 2, catalog_pick: true },
            { source: 'manual', name: 'Không có sku nhưng catalog_pick', counted_qty: 1, catalog_pick: true },
        ] });
        assert.deepEqual(p.items[0], { source: 'manual', sku: null, name: 'Kẹo lạ', unit: 'Gói', system_qty: null, counted_qty: 3, diff: null, note: 'hàng mới', catalog_pick: false });
        assert.deepEqual([p.items[1].sku, p.items[1].catalog_pick, p.items[1].system_qty, p.items[1].diff], ['BOTCANH02', true, null, null]);
        assert.equal(p.items[2].catalog_pick, false); // catalog_pick chỉ có nghĩa khi có sku
        assert.deepEqual(p.warnings, []);
    });
    it('manual thiếu tên / counted không hợp lệ / âm → LOẠI dòng + warnings, KHÔNG từ chối payload; dòng khác giữ nguyên', () => {
        const p = normalizeVnpostStockCheck({ kind: 'vnpost', items: [
            sys({}),
            { source: 'manual', name: '', counted_qty: 2 },
            { source: 'manual', name: 'Không đếm' },
            { source: 'manual', name: 'Âm', counted_qty: -1 },
            { source: 'manual', name: 'OK', counted_qty: 0 },
        ] });
        assert.deepEqual(p.items.map((x) => x.name), ['SP 1', 'OK']);
        assert.equal(p.warnings.length, 3);
        assert.match(p.warnings[0], /Dòng 2 .*thiếu tên/);
        assert.match(p.warnings[1], /Dòng 3 .*"Không đếm".*≥ 0/);
        assert.match(p.warnings[2], /Dòng 4 .*"Âm"/);
        // counted_qty của manual không phải số → vẫn ném lỗi như quy tắc cũ (num)
        assert.throws(() => normalizeVnpostStockCheck({ kind: 'vnpost', items: [{ source: 'manual', name: 'x', counted_qty: 'abc' }] }), /counted_qty dòng 1/);
    });
    it('manual trùng SKU dòng system (không phân biệt hoa/thường) → gộp: system chưa đếm nhận counted+note, system đã đếm giữ số; warning gộp', () => {
        const p = normalizeVnpostStockCheck({ kind: 'vnpost', items: [
            sys({ sku: '0512B', counted_qty: null }),
            sys({ sku: '0311B', name: 'SP 2', system_qty: 3, counted_qty: 4 }),
            { source: 'manual', sku: '0512b', name: 'SP 1 (danh mục)', counted_qty: 6, note: 'từ danh mục', catalog_pick: true },
            { source: 'manual', sku: '0311B', name: 'SP 2', counted_qty: 9 },
            { source: 'manual', sku: 'NEW', name: 'Ngoài DS', counted_qty: 1 },
        ] });
        assert.deepEqual(p.items.map((x) => [x.source, x.sku, x.counted_qty, x.diff, x.note]), [
            ['system', '0512B', 6, -1, 'từ danh mục'],
            ['system', '0311B', 4, 1, ''],
            ['manual', 'NEW', 1, null, ''],
        ]);
        assert.equal(p.warnings.length, 2);
        assert.match(p.warnings[0], /Gộp trùng SKU 0512b/);
        assert.match(p.warnings[1], /Gộp trùng SKU 0311B.*giữ số hệ thống/);
    });
});
