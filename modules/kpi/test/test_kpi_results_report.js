const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const rr = require('../lib/results_report');

function makeFakeCell() {
    class FakeStyle { getFont() { return { setIsBold() {}, setSize() {} }; } setHorizontalAlignment() {} setVerticalAlignment() {} setIsTextWrapped() {} setCustom() {} setBorder() {} }
    class FakeCells {
        constructor() { this.grid = new Map(); this.merges = []; }
        get(r, c) { const k = r + ',' + c; if (!this.grid.has(k)) this.grid.set(k, {}); const s = this.grid.get(k); return { putValue: (v) => { s.value = v; }, setStyle: () => {} }; }
        merge(r, c, nr, nc) { this.merges.push([r, c, nr, nc]); }
        setColumnWidth() {} setRowHeight() {}
    }
    class FakeWs { constructor() { this.cells = new FakeCells(); this.name = ''; } getCells() { return this.cells; } setName(n) { this.name = n; } }
    class FakeWb {
        constructor() { this.sheets = [new FakeWs()]; }
        getWorksheets() { const self = this; return { get: (i) => self.sheets[i || 0], add: () => { self.sheets.push(new FakeWs()); return self.sheets.length - 1; } }; }
        createStyle() { return new FakeStyle(); }
        save() { return Buffer.from('xlsx'); }
    }
    return { Workbook: FakeWb, TextAlignmentType: {}, BorderType: {}, CellBorderType: {}, Color: {}, SaveFormat: { Xlsx: 1 } };
}

// Dòng director (channel_revenue) như by_saleman trả
const DIR = [{
    saleman: 5, saleman_name: 'Hà Mạnh Tùng', kpi: 9, target: 12000000000, actual_value: 10000000000, pct: 83.3,
    lines: [
        { key: 'oem', label: 'Hàng G20', target: 2400000000, actual: 2000000000, pct: 83.3 },
        { key: 'khac', label: 'Hàng Phân phối', target: 9600000000, actual: 8000000000, pct: 83.3 },
    ],
}];
// Dòng NVKD + defMap
const NVKD = [
    { saleman: 7, saleman_name: 'Hoàng Thị Lanh', kpi: 10, target: 130, actual_value: 90, pct: 69.2 },
    { saleman: 7, saleman_name: 'Hoàng Thị Lanh', kpi: 11, target: 25, actual_value: 20, pct: 80 },
    { saleman: 7, saleman_name: 'Hoàng Thị Lanh', kpi: 12, target: 2000000000, actual_value: 1200000000, pct: 60, lines: [
        { key: 'combo', target: 500000000, actual: 400000000, pct: 80 },
        { key: 'bac_thang', target: 1500000000, actual: 800000000, pct: 53.3 },
    ] },
];
const DEFMAP = { 10: { code: 'CUST_REPEAT', object: 'member' }, 11: { object: 'combo' }, 12: { object: 'revenue_collected' } };

describe('results_report · build_section1 (kết quả kênh — Tổng/G20/Phân phối có CT/TĐ/%)', () => {
    const s1 = rr.build_section1(DIR, '2026-06');
    it('3 nhóm metric × 3 lá (CT/TĐ/%)', () => {
        assert.equal(s1.metric_groups.length, 3);
        assert.deepEqual(s1.metric_groups[0].cols.map((c) => c.leaf), ['Chỉ tiêu', 'Thực đạt', '%']);
    });
    it('dòng giám đốc: tổng + G20 + Phân phối', () => {
        const r = s1.rows[0];
        assert.equal(r.position, 'Giám đốc dự án BTNET');
        assert.equal(r.tong_ct, 12000000000);
        assert.equal(r.tong_td, 10000000000);
        assert.equal(r.g20_td, 2000000000);
        assert.equal(r.pp_td, 8000000000);
        assert.equal(r.g20_pct, 83.3);
    });
});

describe('results_report · build_section2 (KPI NVKD — mỗi KPI có CT/TĐ/%)', () => {
    const s2 = rr.build_section2(NVKD, DEFMAP, '2026-06');
    const r = s2.rows[0];
    it('KPI1/2 + KPI3 tách Combo/Bậc thang, mỗi cái CT/TĐ/%', () => {
        assert.equal(s2.metric_groups.length, 4);
        assert.equal(r.k1_ct, 130); assert.equal(r.k1_td, 90); assert.equal(r.k1_pct, 69.2);
        assert.equal(r.k2_td, 20);
        assert.equal(r.k3c_ct, 500000000); assert.equal(r.k3c_td, 400000000); assert.equal(r.k3c_pct, 80);
        assert.equal(r.k3b_td, 800000000); assert.equal(r.k3b_pct, 53.3);
    });
    it('có cột Ghi chú (trailing) + dòng Tổng (pct = ΣTĐ/ΣCT)', () => {
        assert.equal(s2.trailing[0].id, 'note');
        assert.equal(s2.total.k1_ct, 130);
        assert.equal(s2.total.k3c_pct, 80); // 400tr/500tr
    });
});

describe('results_report · render (1 sheet, 2 mục)', () => {
    it('1 sheet "Kết quả KPI" chứa cả Mục I và Mục II', () => {
        const Cell = makeFakeCell();
        const s1 = rr.build_section1(DIR, '2026-06');
        const s2 = rr.build_section2(NVKD, DEFMAP, '2026-06');
        const wb = rr.render(Cell, { section1: s1, section2: s2 });
        assert.equal(wb.sheets.length, 1);
        assert.equal(wb.sheets[0].name, 'Kết quả KPI');
        const vals = [...wb.sheets[0].cells.grid.values()].map((s) => String(s.value));
        assert.ok(vals.some((v) => /KẾT QUẢ DOANH SỐ KÊNH/.test(v)));
        assert.ok(vals.some((v) => /KẾT QUẢ KPI NHÂN VIÊN BÁN HÀNG/.test(v)));
        assert.ok(vals.some((v) => /Thực đạt/.test(v)));
        assert.ok(vals.some((v) => /KPI 3 - DS hàng Bậc thang/.test(v)));
    });
});

describe('results_report · build_workbook', () => {
    function db(assignments, defs) {
        return {
            getModel: (n) => {
                if (n === 'kpi.assignment') return { read: async () => assignments };
                if (n === 'kpi.definition') return { search: async () => defs };
                if (n === 'user') return { first: async () => null, search: async () => [] };
                return { search: async () => [], first: async () => null, read: async () => [] };
            },
            pool: { query: async () => ({ rows: [{}] }) },
        };
    }
    it('thiếu period → 400', async () => {
        await assert.rejects(() => rr.build_workbook(db([], []), {}), (e) => e.status === 400);
    });
    it('gộp director + NVKD → Buffer 1 sheet', async () => {
        const assignments = [
            { saleman: 5, saleman_name: 'GĐ', kpi: 9, target: 12000000000, source: 'manual', actual: { value: 10000000000, meta: { lines: DIR[0].lines } } },
            { saleman: 7, saleman_name: 'Lanh', kpi: 10, target: 130, source: 'manual', actual: { value: 90 } },
            { saleman: 7, saleman_name: 'Lanh', kpi: 12, target: 2000000000, source: 'manual', actual: { value: 1200000000, meta: { lines: NVKD[2].lines } } },
        ];
        const defs = [
            { id: 9, code: 'CHANNEL_REVENUE', object: 'channel_revenue' },
            { id: 10, code: 'CUST_REPEAT', object: 'member' },
            { id: 12, code: 'REVENUE_COLLECTED', object: 'revenue_collected' },
        ];
        const buf = await rr.build_workbook(db(assignments, defs), { period: '2026-06', _cell: makeFakeCell() });
        assert.ok(Buffer.isBuffer(buf));
    });
});
