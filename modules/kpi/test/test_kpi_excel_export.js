const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
    build_layout, render, build_assignment_workbook, load_aspose,
} = require('../lib/excel_export');

// ---------------------------------------------------------------------------
// Fixture §6b: 2 NVKD × 2 loại KPI, loại "Doanh thu" có 2 điều kiện sàn theo
// metric (DS_COMBO, DS_BAC_THANG) + 1 điều kiện formula (→ cột "Điều kiện khác").
// Cấu trúc record đúng như kpi.assignment.read() trả về cho màn ③.
// ---------------------------------------------------------------------------
function fixture() {
    return [
        {
            id: 101, saleman: 1, saleman_name: 'Nguyễn Văn An', kpi: 11, kpi_name: 'Doanh thu',
            kpi_unit: 'VNĐ', period: '2026-05', target: 1300000000, weight: 2, logic: 'ALL',
            note: 'Ưu tiên combo',
            conditions: [
                { id: 1, label: 'Sàn DS hàng Combo', cond_type: 'compare', metric: 'DS_COMBO', operator: '>=', threshold: 250000000 },
                { id: 2, label: 'Sàn DS bậc thang', cond_type: 'compare', metric: 'DS_BAC_THANG', operator: '>=', threshold: 1000000000 },
                { id: 3, label: 'Tỷ lệ combo', cond_type: 'formula', formula: 'DS_COMBO / target * 100', operator: '>=', threshold: 20 },
            ],
        },
        {
            id: 102, saleman: 2, saleman_name: 'Trần Thị Bình', kpi: 11, kpi_name: 'Doanh thu',
            kpi_unit: 'VNĐ', period: '2026-05', target: 900000000, weight: 1, logic: 'ALL', note: '',
            conditions: [
                { id: 4, label: 'Sàn DS hàng Combo', cond_type: 'compare', metric: 'DS_COMBO', operator: '>=', threshold: 200000000 },
            ],
        },
        {
            id: 103, saleman: 1, saleman_name: 'Nguyễn Văn An', kpi: 12, kpi_name: 'Số khách hàng mua lại',
            kpi_unit: 'thành viên', period: '2026-05', target: 5, weight: 1, note: '', conditions: [],
        },
        {
            id: 104, saleman: 2, saleman_name: 'Trần Thị Bình', kpi: 12, kpi_name: 'Số khách hàng mua lại',
            kpi_unit: 'thành viên', period: '2026-05', target: 3, weight: 1, note: 'Theo dõi tháng đầu', conditions: [],
        },
    ];
}

// ---------------------------------------------------------------------------
// FakeCell — mô phỏng đúng bề mặt API aspose.cells.node mà render() sử dụng
// (đối chiếu packages/aspose.cells.node/types.d.ts). Cho phép kiểm tra lưới ô,
// merge và style trên macOS, nơi gói thật không chạy được (chỉ Linux x64).
// ---------------------------------------------------------------------------
function makeFakeCell() {
    class FakeFont {
        constructor() { this.bold = false; this.size = null; }
        setIsBold(v) { this.bold = v; }
        setSize(v) { this.size = v; }
    }
    class FakeStyle {
        constructor() { this.font = new FakeFont(); this.borders = []; }
        getFont() { return this.font; }
        setHorizontalAlignment(v) { this.h_align = v; }
        setVerticalAlignment(v) { this.v_align = v; }
        setIsTextWrapped(v) { this.wrapped = v; }
        setCustom(v) { this.custom = v; }
        setBorder(type, style_, color) { this.borders.push([type, style_, color]); return true; }
    }
    class FakeCells {
        constructor() { this.grid = new Map(); this.merges = []; this.widths = {}; this.heights = {}; }
        _cell(r, c) {
            const key = `${r},${c}`;
            if (!this.grid.has(key)) this.grid.set(key, {});
            return this.grid.get(key);
        }
        get(r, c) {
            const slot = this._cell(r, c);
            return {
                putValue: (v) => { slot.value = v; },
                setStyle: (s) => { slot.style = s; },
            };
        }
        merge(r, c, nr, nc) { this.merges.push([r, c, nr, nc]); }
        setColumnWidth(c, w) { this.widths[c] = w; }
        setRowHeight(r, h) { this.heights[r] = h; }
    }
    class FakeWorksheet {
        constructor() { this.cells = new FakeCells(); this.name = null; }
        getCells() { return this.cells; }
        setName(n) { this.name = n; }
    }
    class FakeWorkbook {
        constructor() { this.ws = new FakeWorksheet(); FakeWorkbook.last = this; }
        getWorksheets() { return { get: () => this.ws }; }
        createStyle() { return new FakeStyle(); }
        save() { return new Uint8Array([0x50, 0x4b, 0x03, 0x04]); }
    }
    return {
        Workbook: FakeWorkbook,
        SaveFormat: { Xlsx: 6 },
        TextAlignmentType: { Center: 1802, Left: 1796 },
        BorderType: { LeftBorder: 1, RightBorder: 2, TopBorder: 4, BottomBorder: 8 },
        CellBorderType: { Thin: 1 },
        Color: { Black: { argb: 0xff000000 } },
    };
}

function ids(layout) {
    return layout.columns.map((c) => c.id);
}

describe('excel_export · build_layout — cột & header 2 tầng (§6b)', () => {
    const layout = build_layout(fixture(), '2026-05');

    it('tiêu đề + tên sheet theo kỳ MM/YYYY', () => {
        assert.equal(layout.title, 'CHỈ TIÊU KPI NHÂN VIÊN KINH DOANH THÁNG 05/2026');
        assert.equal(layout.sheet_name, 'Chỉ tiêu 05-2026');
    });
    it('đủ 9 cột đúng thứ tự: cố định + nhóm KPI + Trọng số + Ghi chú', () => {
        assert.deepEqual(ids(layout), [
            'stt', 'name',
            'target:11', 'metric:11:DS_COMBO', 'metric:11:DS_BAC_THANG', 'other:11',
            'target:12',
            'weight', 'note',
        ]);
    });
    it('nhãn cột con: Chỉ tiêu + "label phổ biến nhất (toán tử)" + Điều kiện khác', () => {
        assert.deepEqual(layout.columns.map((c) => c.label), [
            'STT', 'Nhân viên',
            'Chỉ tiêu', 'Sàn DS hàng Combo (≥)', 'Sàn DS bậc thang (≥)', 'Điều kiện khác',
            'Chỉ tiêu',
            'Trọng số', 'Ghi chú',
        ]);
    });
    it('header tầng 1: mỗi loại KPI một nhóm merge ngang, kèm đơn vị', () => {
        assert.deepEqual(layout.groups, [
            { label: 'Doanh thu (VNĐ)', from: 2, span: 4 },
            { label: 'Số khách hàng mua lại (thành viên)', from: 6, span: 1 },
        ]);
    });
    it('có weight ≠ 1 → giữ cột Trọng số', () => {
        assert.equal(layout.has_weight, true);
    });
    it('mọi weight = 1 → bỏ cột Trọng số (§6b "đơn giản")', () => {
        const all1 = fixture().map((a) => Object.assign({}, a, { weight: 1 }));
        const l2 = build_layout(all1, '2026-05');
        assert.equal(l2.has_weight, false);
        assert.ok(!ids(l2).includes('weight'));
        assert.equal(l2.columns.length, 8);
    });
});

describe('excel_export · build_layout — dòng dữ liệu & dòng tổng', () => {
    const layout = build_layout(fixture(), '2026-05');

    it('mỗi NVKD một dòng, sắp theo tên', () => {
        assert.equal(layout.rows.length, 2);
        assert.equal(layout.rows[0].cells.name, 'Nguyễn Văn An');
        assert.equal(layout.rows[1].cells.name, 'Trần Thị Bình');
        assert.equal(layout.rows[0].cells.stt, 1);
        assert.equal(layout.rows[1].cells.stt, 2);
    });
    it('ô = target/ngưỡng của từng người', () => {
        const an = layout.rows[0].cells;
        assert.equal(an['target:11'], 1300000000);
        assert.equal(an['metric:11:DS_COMBO'], 250000000);
        assert.equal(an['metric:11:DS_BAC_THANG'], 1000000000);
        assert.equal(an['target:12'], 5);
    });
    it('điều kiện formula (không metric) → chuỗi diễn giải ở "Điều kiện khác"', () => {
        assert.equal(layout.rows[0].cells['other:11'], 'Đạt khi: (DS_COMBO / target * 100) ≥ 20');
        assert.equal(layout.rows[1].cells['other:11'], undefined);
    });
    it('người không có điều kiện/loại KPI tương ứng → ô trống', () => {
        const binh = layout.rows[1].cells;
        assert.equal(binh['metric:11:DS_COMBO'], 200000000);
        assert.equal(binh['metric:11:DS_BAC_THANG'], undefined);
    });
    it('Trọng số gộp dạng "Tên KPI: w"; Ghi chú gộp note', () => {
        assert.equal(layout.rows[0].cells.weight, 'Doanh thu: 2\nSố khách hàng mua lại: 1');
        assert.equal(layout.rows[0].cells.note, 'Ưu tiên combo');
        assert.equal(layout.rows[1].cells.note, 'Theo dõi tháng đầu');
    });
    it('dòng Tổng cộng các cột số (chỉ tiêu + ngưỡng)', () => {
        assert.deepEqual(layout.total, {
            'target:11': 2200000000,
            'metric:11:DS_COMBO': 450000000,
            'metric:11:DS_BAC_THANG': 1000000000,
            'target:12': 8,
        });
    });
    it('khối ký 3 cột cuối sheet', () => {
        assert.equal(layout.sign.heading, 'Đề xuất & phê duyệt bởi');
        assert.deepEqual(layout.sign.boxes, ['Người lập', 'Quản lý duyệt', 'Phòng ban phối hợp']);
    });
    it('kỳ sai định dạng → báo lỗi tiếng Việt, status 400', () => {
        assert.throws(() => build_layout(fixture(), '2026-5'), (e) => /không hợp lệ/.test(e.message) && e.status === 400);
        assert.throws(() => build_layout(fixture(), '2026-13'), /không hợp lệ/);
        assert.throws(() => build_layout(fixture(), ''), /không hợp lệ/);
    });
});

describe('excel_export · render — lưới ô qua FakeCell (API aspose đã đối chiếu types.d.ts)', () => {
    const Cell = makeFakeCell();
    const layout = build_layout(fixture(), '2026-05');
    const wb = render(Cell, layout);
    const cells = wb.getWorksheets().get(0).cells;
    const val = (r, c) => (cells.grid.get(`${r},${c}`) || {}).value;
    const style = (r, c) => (cells.grid.get(`${r},${c}`) || {}).style;
    const hasMerge = (m) => cells.merges.some((x) => x.join(',') === m.join(','));

    it('tên sheet + dòng 1 tiêu đề merge toàn bảng, đậm, căn giữa', () => {
        assert.equal(wb.getWorksheets().get(0).name, 'Chỉ tiêu 05-2026');
        assert.equal(val(0, 0), 'CHỈ TIÊU KPI NHÂN VIÊN KINH DOANH THÁNG 05/2026');
        assert.ok(hasMerge([0, 0, 1, 9]));
        assert.equal(style(0, 0).font.bold, true);
        assert.equal(style(0, 0).h_align, Cell.TextAlignmentType.Center);
    });
    it('header 2 tầng: cột cố định merge dọc, nhóm KPI merge ngang', () => {
        assert.equal(val(1, 0), 'STT');
        assert.equal(val(1, 1), 'Nhân viên');
        assert.ok(hasMerge([1, 0, 2, 1]));
        assert.ok(hasMerge([1, 1, 2, 1]));
        assert.equal(val(1, 2), 'Doanh thu (VNĐ)');
        assert.ok(hasMerge([1, 2, 1, 4]));
        assert.equal(val(1, 6), 'Số khách hàng mua lại (thành viên)');
        assert.equal(val(2, 2), 'Chỉ tiêu');
        assert.equal(val(2, 3), 'Sàn DS hàng Combo (≥)');
        assert.equal(val(2, 4), 'Sàn DS bậc thang (≥)');
        assert.equal(val(2, 5), 'Điều kiện khác');
        assert.ok(hasMerge([1, 7, 2, 1])); // Trọng số
        assert.ok(hasMerge([1, 8, 2, 1])); // Ghi chú
        assert.equal(style(1, 0).font.bold, true);
        assert.equal(style(2, 3).borders.length, 4);
    });
    it('dòng dữ liệu: số giữ kiểu number + định dạng "#,##0" (phân tách hàng nghìn)', () => {
        assert.equal(val(3, 1), 'Nguyễn Văn An');
        assert.equal(val(3, 2), 1300000000);
        assert.equal(typeof val(3, 2), 'number');
        assert.equal(style(3, 2).custom, '#,##0');
        assert.equal(val(4, 2), 900000000);
        assert.equal(val(4, 4), undefined); // Bình không có sàn DS bậc thang
        assert.ok(style(4, 4), 'ô trống vẫn phải có style (border)');
    });
    it('dòng Tổng: nhãn merge 2 cột cố định + tổng các cột số, in đậm', () => {
        assert.equal(val(5, 0), 'Tổng');
        assert.ok(hasMerge([5, 0, 1, 2]));
        assert.equal(val(5, 2), 2200000000);
        assert.equal(val(5, 3), 450000000);
        assert.equal(val(5, 6), 8);
        assert.equal(style(5, 2).font.bold, true);
        assert.equal(style(5, 2).custom, '#,##0');
    });
    it('khối ký: 2 dòng trống rồi heading merge toàn bảng + 3 cột ký', () => {
        assert.equal(val(6, 0), undefined);
        assert.equal(val(7, 0), undefined);
        assert.equal(val(8, 0), 'Đề xuất & phê duyệt bởi');
        assert.ok(hasMerge([8, 0, 1, 9]));
        assert.equal(val(9, 0), 'Người lập');
        assert.equal(val(9, 3), 'Quản lý duyệt');
        assert.equal(val(9, 6), 'Phòng ban phối hợp');
        assert.ok(hasMerge([9, 0, 1, 3]));
        assert.ok(hasMerge([9, 3, 1, 3]));
        assert.ok(hasMerge([9, 6, 1, 3]));
    });
});

describe('excel_export · build_assignment_workbook', () => {
    function fakeDb(assignments, captured) {
        return {
            getModel(name) {
                assert.equal(name, 'kpi.assignment');
                return {
                    read: async (domains) => {
                        if (captured) captured.domains = domains;
                        const period = domains.find((d) => d[0] === 'period')[2];
                        const saleman = (domains.find((d) => d[0] === 'saleman') || [])[2];
                        return assignments.filter((a) => a.period === period && (!saleman || a.saleman === saleman));
                    },
                };
            },
        };
    }

    it('thiếu kỳ → từ chối với message tiếng Việt, status 400', async () => {
        await assert.rejects(
            build_assignment_workbook(fakeDb(fixture()), {}),
            (e) => /Thiếu kỳ/.test(e.message) && e.status === 400,
        );
    });
    it('kỳ sai định dạng / NVKD không phải số → status 400 (không rơi xuống 500)', async () => {
        await assert.rejects(
            build_assignment_workbook(fakeDb(fixture()), { period: '2026-5', _cell: makeFakeCell() }),
            (e) => /không hợp lệ/.test(e.message) && e.status === 400,
        );
        await assert.rejects(
            build_assignment_workbook(fakeDb(fixture()), { period: '2026-05', saleman: 'abc', _cell: makeFakeCell() }),
            (e) => /saleman/.test(e.message) && e.status === 400,
        );
    });
    it('kỳ không có assignment → báo "chưa có KPI"', async () => {
        await assert.rejects(
            build_assignment_workbook(fakeDb(fixture()), { period: '2030-01', _cell: makeFakeCell() }),
            /chưa có KPI/,
        );
    });
    it('trả Buffer xlsx + truyền đúng domain lọc kỳ/NVKD', async () => {
        const captured = {};
        const buf = await build_assignment_workbook(fakeDb(fixture(), captured), {
            period: '2026-05', saleman: 2, _cell: makeFakeCell(),
        });
        assert.ok(Buffer.isBuffer(buf));
        assert.deepEqual(captured.domains, [['period', '=', '2026-05'], ['saleman', '=', 2]]);
    });
    it('lọc 1 NVKD → chỉ 1 dòng dữ liệu', async () => {
        const Cell = makeFakeCell();
        await build_assignment_workbook(fakeDb(fixture()), { period: '2026-05', saleman: 2, _cell: Cell });
        const cells = Cell.Workbook.last.ws.cells;
        assert.equal(cells.grid.get('3,1').value, 'Trần Thị Bình');
        assert.equal(cells.grid.get('4,0').value, 'Tổng');
    });

    const Real = load_aspose();
    it('aspose không nạp được (stub macOS / thiếu gói) → lỗi 501 rõ ràng',
        { skip: Real ? 'có aspose thật — case 501 không xảy ra trên môi trường này' : false },
        async () => {
            await assert.rejects(
                build_assignment_workbook(fakeDb(fixture()), { period: '2026-05' }),
                (e) => e.status === 501 && /aspose/.test(e.message),
            );
        });
    it('aspose thật (Linux x64): mở lại workbook — số dòng, header gộp, giá trị ô, dòng tổng',
        { skip: Real ? false : 'aspose.cells.node là stub trên máy này (chỉ chạy Linux x64)' },
        async () => {
            const buf = await build_assignment_workbook(fakeDb(fixture()), { period: '2026-05' });
            const wb = new Real.Workbook(new Uint8Array(buf));
            const ws = wb.getWorksheets().get(0);
            const cells = ws.getCells();
            assert.equal(cells.get(0, 0).getValue(), 'CHỈ TIÊU KPI NHÂN VIÊN KINH DOANH THÁNG 05/2026');
            assert.equal(cells.get(1, 2).getValue(), 'Doanh thu (VNĐ)');
            assert.equal(cells.get(2, 3).getValue(), 'Sàn DS hàng Combo (≥)');
            assert.equal(cells.get(3, 1).getValue(), 'Nguyễn Văn An');
            assert.equal(Number(cells.get(3, 2).getValue()), 1300000000);
            assert.equal(cells.get(5, 0).getValue(), 'Tổng');
            assert.equal(Number(cells.get(5, 2).getValue()), 2200000000);
            assert.equal(cells.getMaxRow(), 9); // 0..9: tiêu đề→khối ký
        });
});
