/**
 * lib/line_template.js — Xuất .xlsx "Điểm bán trong tuyến" (mẫu import + export dữ liệu hiện có).
 *
 * Khác print_table_to_res (không border/footer): file này TỰ vẽ bằng aspose để có:
 *   - Header tô đậm + border + nền nhạt + canh giữa.
 *   - Dữ liệu có border.
 *   - Khối HƯỚNG DẪN (chú thích từng trường) IN Ở CUỐI bảng, chữ nhỏ, xám.
 *
 * Tách render(Cell, rows) (vẽ) khỏi build_buffer (nạp aspose) để TEST trên macOS (tiêm fake Cell).
 * Gói aspose.cells.node thật chỉ chạy Linux x64 — máy dev dùng stub → build_buffer trả null.
 */
const { COLUMNS, NOTES } = require('./excel');

/** Nạp aspose.cells.node; trả null nếu thiếu gói hoặc đang là stub local (macOS). */
function load_aspose() {
    let Cell;
    try {
        Cell = require('aspose.cells.node');
    } catch (e) {
        return null;
    }
    if (!Cell || Cell.__localStub || !Cell.Workbook) return null;
    return Cell;
}

function make_styles(Cell, wb) {
    const { TextAlignmentType, BorderType, CellBorderType, Color } = Cell;
    const bordered = (style) => {
        for (const bt of [BorderType.TopBorder, BorderType.BottomBorder, BorderType.LeftBorder, BorderType.RightBorder]) {
            style.setBorder(bt, CellBorderType.Thin, Color.Black);
        }
        return style;
    };
    const header = bordered(wb.createStyle());
    header.getFont().setIsBold(true);
    header.setHorizontalAlignment(TextAlignmentType.Center);
    header.setVerticalAlignment(TextAlignmentType.Center);
    header.setIsTextWrapped(true);
    try { header.setForegroundColor(Color.fromArgb(221, 235, 247)); header.setPattern(Cell.BackgroundType.Solid); } catch (e) { /* nền tùy chọn */ }

    const body = bordered(wb.createStyle());
    body.setVerticalAlignment(TextAlignmentType.Center);

    const noteTitle = wb.createStyle();
    noteTitle.getFont().setIsBold(true);

    const note = wb.createStyle();
    note.getFont().setSize(10);
    try { note.getFont().setColor(Color.Gray); } catch (e) { /* màu tùy chọn */ }
    note.setIsTextWrapped(true);

    return { header, body, noteTitle, note };
}

/** Vẽ workbook từ rows (keyed theo COLUMNS.key). Trả Cell.Workbook. */
function render(Cell, rows) {
    rows = rows || [];
    const wb = new Cell.Workbook();
    const ws = wb.getWorksheets().get(0);
    ws.setName('Điểm bán trong tuyến');
    const cells = ws.getCells();
    const st = make_styles(Cell, wb);
    const ncols = COLUMNS.length;

    // Độ rộng cột
    COLUMNS.forEach((c, j) => cells.setColumnWidth(j, c.width || 20));

    // Header
    COLUMNS.forEach((c, j) => {
        const cell = cells.get(0, j);
        cell.putValue(c.label);
        cell.setStyle(st.header);
    });
    cells.setRowHeight(0, 32);

    // Dữ liệu (có border)
    rows.forEach((row, i) => {
        COLUMNS.forEach((c, j) => {
            const cell = cells.get(i + 1, j);
            const v = row[c.key];
            if (v !== null && v !== undefined && v !== '') cell.putValue(v);
            cell.setStyle(st.body);
        });
    });

    // Khối HƯỚNG DẪN ở cuối (cách dữ liệu 1 dòng trống), gộp ô toàn chiều rộng, chữ nhỏ
    let nr = rows.length + 2;
    NOTES.forEach((line, idx) => {
        const cell = cells.get(nr, 0);
        cell.putValue(line);
        cell.setStyle(idx === 0 ? st.noteTitle : st.note);
        if (ncols > 1) cells.merge(nr, 0, 1, ncols);
        nr++;
    });

    return wb;
}

/** rows → Buffer xlsx. opts._cell: tiêm fake aspose cho test. Trả null nếu không có aspose. */
function build_buffer(rows, opts = {}) {
    const Cell = opts._cell || load_aspose();
    if (!Cell) return null;
    const wb = render(Cell, rows);
    return Buffer.from(wb.save(Cell.SaveFormat.Xlsx));
}

module.exports = { load_aspose, make_styles, render, build_buffer };
