const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { build_matrix, build_layout, render } = require('../lib/channel_report');

// --- mock db cho build_matrix (collect → assignment.read + definition.search; rồi channel.target.read) ---
function mockDb({ assignments, defs, channelTargets }) {
    return {
        getModel(name) {
            if (name === 'kpi.assignment') return { read: async () => assignments };
            if (name === 'kpi.definition') return { search: async () => defs };
            if (name === 'kpi.channel.target') {
                return { read: async (dom) => { const id = dom[0][2]; return channelTargets.filter((c) => c.id === id); } };
            }
            throw new Error('model bất ngờ: ' + name);
        },
    };
}

function fixture() {
    return {
        assignments: [{
            id: 1, kpi: 10, saleman: 5, saleman_name: 'Hà Mạnh Tùng', target: 12000000000,
            source: 'auto', actual: null, meta: { channel: { target_id: 7, ratio: { oem: 20, khac: 80 } } },
        }],
        defs: [{ id: 10, code: 'CHANNEL_REVENUE', object: 'channel_revenue' }],
        channelTargets: [{
            id: 7, owner: 3, amount: 12000000000,
            detail: { customer_group: [{ customer_group: 100, customer_group_name: 'Shop', amount: 12000000000 }], category: [], product: [] },
        }],
    };
}

describe('channel_report · build_matrix', () => {
    it('suy chỉ tiêu G20/Phân phối theo tỉ lệ; gom nhóm thành viên', async () => {
        const f = fixture();
        const m = await build_matrix(mockDb(f), { period: '2026-06' });
        assert.deepEqual(m.groups, [{ id: 100, name: 'Shop' }]);
        assert.equal(m.rows.length, 1);
        const r = m.rows[0];
        assert.equal(r.saleman_name, 'Hà Mạnh Tùng');
        assert.deepEqual(r.total, { tong: 12000000000, g20: 2400000000, khac: 9600000000 });
        assert.deepEqual(r.byGroup[100], { tong: 12000000000, g20: 2400000000, khac: 9600000000 });
        assert.deepEqual(m.ratio, { oem: 20, khac: 80, uniform: true });
    });
    it('bỏ qua assignment không phải channel_revenue / thiếu meta.channel', async () => {
        const f = fixture();
        f.defs[0].object = 'member'; // không phải channel_revenue
        const m = await build_matrix(mockDb(f), { period: '2026-06' });
        assert.equal(m.rows.length, 0);
        assert.deepEqual(m.groups, []);
    });
});

describe('channel_report · build_layout', () => {
    const matrix = {
        period: '2026-06',
        groups: [{ id: 100, name: 'Shop' }],
        ratio: { oem: 20, khac: 80, uniform: true },
        rows: [{
            saleman: 5, saleman_name: 'Hà Mạnh Tùng', ratio: { oem: 20, khac: 80 },
            total: { tong: 12000000000, g20: 2400000000, khac: 9600000000 },
            byGroup: { 100: { tong: 12000000000, g20: 2400000000, khac: 9600000000 } },
        }],
    };
    const layout = build_layout(matrix, '2026-06');

    it('cột: 4 cố định + (Tổng các nhóm + mỗi nhóm) × 3', () => {
        assert.deepEqual(layout.columns.map((c) => c.id), [
            'stt', 'region', 'name', 'position',
            'total:tong', 'total:g20', 'total:khac',
            'g100:tong', 'g100:g20', 'g100:khac',
        ]);
        assert.equal(layout.fixed_count, 4);
    });
    it('header nhóm merge 3 cột: Tổng các nhóm + Shop', () => {
        assert.deepEqual(layout.group_headers, [
            { label: 'TỔNG CÁC NHÓM THÀNH VIÊN', from: 4, span: 3 },
            { label: 'Shop', from: 7, span: 3 },
        ]);
    });
    it('tiêu đề kỳ + nhãn G20 kèm tỉ lệ', () => {
        assert.match(layout.header_title, /CHỈ TIÊU THÁNG 06\/2026/);
        assert.match(layout.columns[5].label, /HÀNG G20/);
        assert.match(layout.columns[5].label, /20%/);
        assert.match(layout.columns[6].label, /HÀNG PHÂN PHỐI/);
        assert.match(layout.columns[6].label, /80%/);
    });
    it('dòng dữ liệu: STT, tên, cột cố định trống, số đúng', () => {
        const cells = layout.rows[0].cells;
        assert.equal(cells.stt, 1);
        assert.equal(cells.name, 'Hà Mạnh Tùng');
        assert.equal(cells.region, '');
        assert.equal(cells.position, '');
        assert.equal(cells['total:tong'], 12000000000);
        assert.equal(cells['total:g20'], 2400000000);
        assert.equal(cells['g100:khac'], 9600000000);
    });
    it('kỳ sai định dạng → lỗi tiếng Việt status 400', () => {
        assert.throws(() => build_layout(matrix, '2026-6'), (e) => /không hợp lệ/.test(e.message) && e.status === 400);
    });
});

describe('channel_report · render (FakeCell)', () => {
    function makeFakeCell() {
        class FakeStyle { getFont() { return { setIsBold() {}, setSize() {} }; } setHorizontalAlignment() {} setVerticalAlignment() {} setIsTextWrapped() {} setCustom() {} setBorder() {} }
        class FakeCells {
            constructor() { this.grid = new Map(); this.merges = []; }
            get(r, c) { const k = r + ',' + c; if (!this.grid.has(k)) this.grid.set(k, {}); const s = this.grid.get(k); return { putValue: (v) => { s.value = v; }, setStyle: () => {} }; }
            merge(r, c, nr, nc) { this.merges.push([r, c, nr, nc]); }
            setColumnWidth() {} setRowHeight() {}
        }
        class FakeWs { constructor() { this.cells = new FakeCells(); } getCells() { return this.cells; } setName() {} }
        class FakeWb { constructor() { this.ws = new FakeWs(); } getWorksheets() { return { get: () => this.ws }; } createStyle() { return new FakeStyle(); } }
        return { Workbook: FakeWb, TextAlignmentType: {}, BorderType: {}, CellBorderType: {}, Color: {} };
    }
    it('vẽ tiêu đề mục + tiêu đề kỳ + dữ liệu, có merge', () => {
        const matrix = {
            period: '2026-06', groups: [{ id: 100, name: 'Shop' }], ratio: { oem: 20, khac: 80, uniform: true },
            rows: [{ saleman: 5, saleman_name: 'Hà Mạnh Tùng', ratio: { oem: 20, khac: 80 }, total: { tong: 12000000000, g20: 2400000000, khac: 9600000000 }, byGroup: { 100: { tong: 12000000000, g20: 2400000000, khac: 9600000000 } } }],
        };
        const Cell = makeFakeCell();
        const wb = render(Cell, build_layout(matrix, '2026-06'));
        const cells = wb.getWorksheets().get(0).cells;
        const val = (r, c) => (cells.grid.get(r + ',' + c) || {}).value;
        assert.equal(val(0, 0), 'I. CHỈ TIÊU DOANH SỐ THEO NHÓM THÀNH VIÊN');
        assert.match(val(1, 4), /CHỈ TIÊU THÁNG 06\/2026/);
        assert.equal(val(2, 4), 'TỔNG CÁC NHÓM THÀNH VIÊN');
        assert.equal(val(2, 7), 'Shop');
        assert.equal(val(3, 4), 'TỔNG CỘNG');
        assert.equal(val(4, 2), 'Hà Mạnh Tùng');
        assert.equal(val(4, 4), 12000000000);
        assert.equal(val(4, 9), 9600000000);
        // merge cột cố định dọc 3 tầng + nhóm ngang 3 cột
        assert.ok(cells.merges.some((m) => m.join(',') === '1,0,3,1'));
        assert.ok(cells.merges.some((m) => m.join(',') === '2,4,1,3'));
    });
});
