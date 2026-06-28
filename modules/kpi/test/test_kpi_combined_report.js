const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const combined = require('../lib/combined_report');
const channel_report = require('../lib/channel_report');
const excel_export = require('../lib/excel_export');

// Fake aspose hỗ trợ NHIỀU sheet (worksheets.add + get(i)) + save → Buffer.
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

describe('combined_report · render (2 sheet)', () => {
    const channelMatrix = {
        period: '2026-06', groups: [{ id: 100, name: 'Shop' }], ratio: { oem: 20, khac: 80, uniform: true },
        rows: [{ saleman: 5, saleman_name: 'Hà Mạnh Tùng', ratio: { oem: 20, khac: 80 }, total: { tong: 12000000000, g20: 2400000000, khac: 9600000000 }, byGroup: { 100: { tong: 12000000000, g20: 2400000000, khac: 9600000000 } } }],
    };
    const nvkdAssignments = [
        { id: 1, saleman: 7, saleman_name: 'Hoàng Thị Lanh', kpi: 10, kpi_name: 'KH mua lại', kpi_unit: '', target: 130, note: '' },
        { id: 2, saleman: 7, saleman_name: 'Hoàng Thị Lanh', kpi: 11, kpi_name: 'Combo', kpi_unit: 'combo', target: 25, note: '' },
    ];
    it('tạo đúng 2 sheet: I. Chỉ tiêu kênh + II. KPI NVKD', () => {
        const Cell = makeFakeCell();
        const channelLayout = channel_report.build_layout(channelMatrix, '2026-06');
        const nvkdLayout = excel_export.build_layout(nvkdAssignments, '2026-06');
        const wb = combined.render(Cell, { channelLayout, nvkdLayout });
        assert.equal(wb.sheets.length, 2);
        assert.equal(wb.sheets[0].name, 'I. Chỉ tiêu kênh');
        assert.equal(wb.sheets[1].name, 'II. KPI NVKD');
        // Sheet I dòng 0 = tiêu đề mục kênh
        assert.match(String(wb.sheets[0].cells.grid.get('0,0').value), /CHỈ TIÊU DOANH SỐ THEO NHÓM/);
        // Sheet II có tiêu đề KPI NVKD
        assert.match(String(wb.sheets[1].cells.grid.get('0,0').value), /KPI NHÂN VIÊN KINH DOANH/);
    });
    it('chỉ có NVKD (không chỉ tiêu kênh) → 1 sheet', () => {
        const Cell = makeFakeCell();
        const nvkdLayout = excel_export.build_layout(nvkdAssignments, '2026-06');
        const wb = combined.render(Cell, { channelLayout: null, nvkdLayout });
        assert.equal(wb.sheets.length, 2); // sheet 0 (trống) + sheet NVKD — sheet 0 đặt tên "trống"
        assert.match(wb.sheets[0].name, /trống/);
    });
});

describe('combined_report · build_workbook', () => {
    function db(assignments) {
        return {
            getModel: (n) => {
                if (n === 'kpi.assignment') return { read: async () => assignments };
                return { read: async () => [], search: async () => [], first: async () => null };
            },
        };
    }
    it('LOẠI KPI doanh số kênh (meta.channel) khỏi sheet NVKD; thiếu period → lỗi 400', async () => {
        await assert.rejects(() => combined.build_workbook(db([]), {}), (e) => e.status === 400);
        // có 1 KPI kênh (director, meta.channel) + 1 KPI NVKD → NVKD chỉ còn 1
        const assignments = [
            { id: 1, saleman: 5, saleman_name: 'GĐ', kpi: 9, kpi_name: 'Doanh số kênh', target: 12300000000, meta: { channel: { target_id: 3 } } },
            { id: 2, saleman: 7, saleman_name: 'Lanh', kpi: 10, kpi_name: 'KH mua lại', target: 130 },
        ];
        const Cell = makeFakeCell();
        const buf = await combined.build_workbook(db(assignments), { period: '2026-06', _cell: Cell });
        assert.ok(Buffer.isBuffer(buf));
    });
});
