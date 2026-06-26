/**
 * lib/combined_report.js — Xuất 1 file .xlsx GỘP sau khi gán xong KPI cả kỳ:
 *   - Sheet "I. Chỉ tiêu kênh"  = ma trận chỉ tiêu kênh (giám đốc) — tái dùng channel_report.
 *   - Sheet "II. KPI NVKD"       = lưới KPI nhân viên kinh doanh — tái dùng excel_export.build_layout.
 * Chỉ lấy dữ liệu hệ thống ĐANG CÓ (chỉ tiêu kênh đã gán + assignment NVKD). KHÔNG gồm
 * VNPOST/Rượu/thực-đạt-kỳ-trước/số-thành-viên.
 *
 * Tách render(Cell, ...) khỏi build_workbook để test trên macOS (fake Cell). aspose chỉ chạy Linux.
 */
const channel_report = require('./channel_report');
const excel_export = require('./excel_export');

function load_aspose() {
    let Cell;
    try { Cell = require('aspose.cells.node'); } catch (e) { return null; }
    if (!Cell || Cell.__localStub || !Cell.Workbook) return null;
    return Cell;
}

function make_styles(Cell, wb) {
    const { TextAlignmentType, BorderType, CellBorderType, Color } = Cell;
    const bordered = (s) => {
        for (const bt of [BorderType.TopBorder, BorderType.BottomBorder, BorderType.LeftBorder, BorderType.RightBorder]) {
            s.setBorder(bt, CellBorderType.Thin, Color.Black);
        }
        return s;
    };
    const section = wb.createStyle();
    section.getFont().setIsBold(true); section.getFont().setSize(12);
    const title = wb.createStyle();
    title.getFont().setIsBold(true); title.getFont().setSize(14);
    title.setHorizontalAlignment(TextAlignmentType.Center); title.setVerticalAlignment(TextAlignmentType.Center);
    const header = bordered(wb.createStyle());
    header.getFont().setIsBold(true);
    header.setHorizontalAlignment(TextAlignmentType.Center); header.setVerticalAlignment(TextAlignmentType.Center);
    header.setIsTextWrapped(true);
    const text = bordered(wb.createStyle());
    text.setVerticalAlignment(TextAlignmentType.Center); text.setIsTextWrapped(true);
    const number = bordered(wb.createStyle());
    number.setCustom('#,##0'); number.setVerticalAlignment(TextAlignmentType.Center);
    const total_text = bordered(wb.createStyle());
    total_text.getFont().setIsBold(true); total_text.setHorizontalAlignment(TextAlignmentType.Center);
    const total_number = bordered(wb.createStyle());
    total_number.getFont().setIsBold(true); total_number.setCustom('#,##0');
    const sign = wb.createStyle();
    sign.getFont().setIsBold(true); sign.setHorizontalAlignment(TextAlignmentType.Center);
    return { section, title, header, text, number, total_text, total_number, sign };
}

function mkPut(cells) {
    return (r, c, v, style) => {
        const cell = cells.get(r, c);
        if (v !== undefined && v !== null && v !== '') cell.putValue(v);
        cell.setStyle(style);
    };
}

/** Sheet I — ma trận chỉ tiêu kênh (giám đốc). layout = channel_report.build_layout. */
function render_channel_sheet(ws, st, layout) {
    const cells = ws.getCells();
    const put = mkPut(cells);
    const ncols = layout.columns.length;
    const fc = layout.fixed_count;
    put(0, 0, layout.section_title, st.section); cells.merge(0, 0, 1, ncols);
    layout.columns.forEach((col, c) => {
        cells.setColumnWidth(c, col.width || 14);
        if (c < fc) { put(1, c, col.label, st.header); cells.merge(1, c, 3, 1); }
    });
    put(1, fc, layout.header_title, st.header); cells.merge(1, fc, 1, ncols - fc);
    for (const gh of layout.group_headers) { put(2, gh.from, gh.label, st.header); cells.merge(2, gh.from, 1, gh.span); }
    for (let c = fc; c < ncols; c++) put(3, c, layout.columns[c].label, st.header);
    cells.setRowHeight(3, 42);
    layout.rows.forEach((row, i) => layout.columns.forEach((col, c) => {
        const v = row.cells[col.id];
        put(4 + i, c, v, col.numeric && typeof v === 'number' ? st.number : st.text);
    }));
}

/** Sheet II — lưới KPI NVKD. layout = excel_export.build_layout. */
function render_nvkd_sheet(ws, st, layout) {
    const cells = ws.getCells();
    const put = mkPut(cells);
    const ncols = layout.columns.length;
    put(0, 0, layout.title, st.title); cells.merge(0, 0, 1, ncols); cells.setRowHeight(0, 26);
    const r1 = 2, r2 = 3, rData = 4; // chừa 1 dòng trống sau tiêu đề
    const in_group = (c) => layout.groups.some((g) => c >= g.from && c < g.from + g.span);
    layout.columns.forEach((col, c) => {
        cells.setColumnWidth(c, col.width || 14);
        put(r1, c, in_group(c) ? undefined : col.label, st.header);
        put(r2, c, in_group(c) ? col.label : undefined, st.header);
        if (!in_group(c)) cells.merge(r1, c, 2, 1);
    });
    for (const g of layout.groups) {
        put(r1, g.from, g.label, st.header);
        if (g.span > 1) cells.merge(r1, g.from, 1, g.span);
    }
    layout.rows.forEach((row, i) => layout.columns.forEach((col, c) => {
        const v = row.cells[col.id];
        put(rData + i, c, v, col.numeric && typeof v === 'number' ? st.number : st.text);
    }));
    const rTotal = rData + layout.rows.length;
    layout.columns.forEach((col, c) => {
        const v = layout.total[col.id];
        put(rTotal, c, c === 0 ? 'Tổng' : v, typeof v === 'number' ? st.total_number : st.total_text);
    });
    cells.merge(rTotal, 0, 1, 2);
    // Khối ký
    const rSign = rTotal + 3;
    put(rSign, 0, layout.sign.heading, st.sign); cells.merge(rSign, 0, 1, ncols);
    layout.sign.boxes.forEach((box, i) => {
        const from = Math.round(i * ncols / 3);
        const span = Math.round((i + 1) * ncols / 3) - from;
        put(rSign + 1, from, box, st.sign);
        if (span > 1) cells.merge(rSign + 1, from, 1, span);
    });
}

/** Vẽ 2 sheet vào 1 workbook. channelLayout/nvkdLayout có thể null (bỏ sheet đó). */
function render(Cell, { channelLayout, nvkdLayout }) {
    const wb = new Cell.Workbook();
    const st = make_styles(Cell, wb);
    const ws0 = wb.getWorksheets().get(0);
    if (channelLayout) {
        ws0.setName('I. Chỉ tiêu kênh');
        render_channel_sheet(ws0, st, channelLayout);
    } else {
        ws0.setName('I. Chỉ tiêu kênh (trống)');
    }
    if (nvkdLayout) {
        const idx = wb.getWorksheets().add();
        const ws1 = wb.getWorksheets().get(idx);
        ws1.setName('II. KPI NVKD');
        render_nvkd_sheet(ws1, st, nvkdLayout);
    }
    return wb;
}

/** Builder chính: gom dữ liệu kỳ (chỉ tiêu kênh + assignment NVKD) → Buffer xlsx. */
async function build_workbook(db, { period, _cell } = {}) {
    if (!period) {
        const e = new Error('Thiếu kỳ (period) — chọn kỳ trước khi xuất Excel');
        e.status = 400; throw e;
    }
    // Sheet I — chỉ tiêu kênh (giám đốc)
    const matrix = await channel_report.build_matrix(db, { period });
    const channelLayout = matrix.rows.length ? channel_report.build_layout(matrix, period) : null;

    // Sheet II — KPI NVKD: assignment của kỳ, LOẠI các KPI doanh số kênh (meta.channel — thuộc Sheet I)
    const assignments = await db.getModel('kpi.assignment').read([['period', '=', period]]);
    const nvkd = assignments.filter((a) => !(a.meta && a.meta.channel));
    const nvkdLayout = nvkd.length ? excel_export.build_layout(nvkd, period) : null;

    if (!channelLayout && !nvkdLayout) {
        const e = new Error(`Kỳ ${period} chưa gán KPI nào (cả chỉ tiêu kênh lẫn NVKD)`);
        e.status = 400; throw e;
    }
    const Cell = _cell || load_aspose();
    if (!Cell) {
        const e = new Error('Xuất Excel cần thư viện aspose.cells.node — chỉ chạy trên server Linux.');
        e.status = 501; throw e;
    }
    const wb = render(Cell, { channelLayout, nvkdLayout });
    return Buffer.from(wb.save(Cell.SaveFormat.Xlsx));
}

module.exports = { load_aspose, make_styles, render, render_channel_sheet, render_nvkd_sheet, build_workbook };
