const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const combined = require('../lib/combined_report');

// Fake aspose 1 sheet (worksheets.get(0)) + save → Buffer.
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

const MATRIX = {
    period: '2026-06', groups: [{ id: 100, name: 'SHOP' }], ratio: { oem: 20, khac: 80, uniform: true },
    rows: [{
        saleman: 5, saleman_name: 'Hà Mạnh Tùng', ratio: { oem: 20, khac: 80 },
        total: { tong: 12000000000, g20: 2400000000, khac: 9600000000 },
        byGroup: { 100: { tong: 12000000000, g20: 2400000000, khac: 9600000000 } },
    }],
};
// NVKD đã gắn def_code/def_object (như build_workbook chuẩn bị)
const NVKD = [
    { saleman: 7, saleman_name: 'Hoàng Thị Lanh', def_code: 'CUST_REPEAT', def_object: 'member', target: 130, note: '' },
    { saleman: 7, saleman_name: 'Hoàng Thị Lanh', def_object: 'combo', target: 25, note: '', meta: { combos: [{ product: 101, qty: 13 }, { product: 202, qty: 12 }] } },
    { saleman: 7, saleman_name: 'Hoàng Thị Lanh', def_object: 'revenue_collected', target: 2000000000, note: 'Bắt đầu làm việc từ ngày 25/08/2025', meta: { revenue_lines: [{ key: 'combo', target: 500000000 }, { key: 'bac_thang', target: 1500000000 }] } },
];
const NAMEMAP = { 101: 'Combo Nhịp sống xanh', 202: 'Combo Tiệc nhẹ có ga' };

describe('combined_report · build_section1 (chỉ tiêu kênh — bỏ VNPOST/Rượu, chức vụ mặc định)', () => {
    const s1 = combined.build_section1(MATRIX, '2026-06');
    it('tiêu đề mục + nhãn cột "Nhân viên phụ trách"', () => {
        assert.equal(s1.section_title, 'I. CHỈ TIÊU DOANH SỐ THEO NHÓM THÀNH VIÊN');
        assert.equal(s1.columns[2].label, 'Nhân viên phụ trách');
    });
    it('chức vụ mặc định "Giám đốc dự án BTNET"', () => {
        assert.equal(s1.rows[0].cells.position, 'Giám đốc dự án BTNET');
    });
    it('KHÔNG có cột VNPOST/Rượu — chỉ tong/g20/khac mỗi nhóm', () => {
        assert.ok(s1.columns.every((c) => !/vnpost|ruou|rượu/i.test(c.id)));
        assert.deepEqual(s1.group_headers.map((g) => g.label), ['TỔNG CÁC NHÓM THÀNH VIÊN', 'SHOP']);
    });
});

describe('combined_report · build_section2 (KPI1/2/3 cố định)', () => {
    const s2 = combined.build_section2(NVKD, '2026-06', NAMEMAP);
    const row = s2.rows[0];
    it('1 NVKD gộp 3 KPI thành 1 dòng', () => {
        assert.equal(s2.rows.length, 1);
        assert.equal(row.position, 'Nhân viên bán hàng');
    });
    it('KPI1 = số KH mua lại (target)', () => {
        assert.equal(row.kpi1, 130);
    });
    it('KPI2 = liệt kê tên combo + tổng', () => {
        assert.equal(row.kpi2_text, 'Tổng số lượng Combo Nhịp sống xanh + Combo Tiệc nhẹ có ga: 25 combo');
    });
    it('KPI3 tách Combo / Bậc thang', () => {
        assert.equal(row.kpi3_combo, 500000000);
        assert.equal(row.kpi3_bac, 1500000000);
    });
    it('Ghi chú lấy từ note', () => {
        assert.equal(row.note, 'Bắt đầu làm việc từ ngày 25/08/2025');
    });
    it('tổng + min (cho ghi chú "tối thiểu")', () => {
        assert.equal(s2.total.kpi1, 130);
        assert.equal(s2.total.kpi3_combo, 500000000);
        assert.equal(s2.total.kpi3_bac, 1500000000);
        assert.equal(s2.min.combo, 500000000);
        assert.equal(s2.min.bac, 1500000000);
    });
});

describe('combined_report · render (1 SHEET, 2 mục)', () => {
    it('1 sheet "Chỉ tiêu KPI" chứa cả Mục I và Mục II', () => {
        const Cell = makeFakeCell();
        const s1 = combined.build_section1(MATRIX, '2026-06');
        const s2 = combined.build_section2(NVKD, '2026-06', NAMEMAP);
        const wb = combined.render(Cell, { section1: s1, section2: s2 });
        assert.equal(wb.sheets.length, 1);
        assert.equal(wb.sheets[0].name, 'Chỉ tiêu KPI');
        const vals = [...wb.sheets[0].cells.grid.values()].map((s) => String(s.value));
        assert.match(String(wb.sheets[0].cells.grid.get('0,0').value), /CHỈ TIÊU DOANH SỐ THEO NHÓM/);
        assert.ok(vals.some((v) => /CHỈ TIÊU NHÂN VIÊN BÁN HÀNG/.test(v)));
        assert.ok(vals.some((v) => /KPI 1 - Số lượng khách hàng mua lại/.test(v)));
        assert.ok(vals.some((v) => /Doanh số hàng bậc thang/.test(v)));
        assert.ok(vals.some((v) => /Tổng số lượng Combo Nhịp sống xanh/.test(v)));
    });
    it('chỉ có NVKD (không chỉ tiêu kênh) → vẫn 1 sheet, Mục II ở trên cùng', () => {
        const Cell = makeFakeCell();
        const s2 = combined.build_section2(NVKD, '2026-06', NAMEMAP);
        const wb = combined.render(Cell, { section1: null, section2: s2 });
        assert.equal(wb.sheets.length, 1);
        assert.equal(String(wb.sheets[0].cells.grid.get('0,0').value), 'II. CHỈ TIÊU NHÂN VIÊN BÁN HÀNG');
    });
});

describe('combined_report · build_workbook', () => {
    function db(assignments, defs, channelTargets, products) {
        return {
            getModel: (n) => {
                if (n === 'kpi.assignment') return { read: async () => assignments };
                if (n === 'kpi.definition') return { search: async () => defs };
                if (n === 'kpi.channel.target') return { read: async () => channelTargets, search: async () => channelTargets };
                if (n === 'product') return { search: async () => products };
                return { read: async () => [], search: async () => [], first: async () => null };
            },
        };
    }
    it('thiếu period → lỗi 400', async () => {
        await assert.rejects(() => combined.build_workbook(db([], [], [], []), {}), (e) => e.status === 400);
    });
    it('LOẠI KPI doanh số kênh (meta.channel) khỏi Mục II; trả Buffer 1 sheet', async () => {
        const assignments = [
            { id: 1, saleman: 5, saleman_name: 'GĐ', kpi: 9, target: 12000000000, meta: { channel: { target_id: 3, ratio: { oem: 20, khac: 80 } } } },
            { id: 2, saleman: 7, saleman_name: 'Lanh', kpi: 10, target: 130 },
        ];
        const defs = [
            { id: 9, code: 'CHANNEL_REVENUE', object: 'channel_revenue' },
            { id: 10, code: 'CUST_REPEAT', object: 'member' },
        ];
        const channelTargets = [{ id: 3, owner: 1, amount: 12000000000, detail: { customer_group: [{ customer_group: 100, customer_group_name: 'SHOP', amount: 12000000000 }] } }];
        const Cell = makeFakeCell();
        const buf = await combined.build_workbook(db(assignments, defs, channelTargets, []), { period: '2026-06', _cell: Cell });
        assert.ok(Buffer.isBuffer(buf));
    });
});
