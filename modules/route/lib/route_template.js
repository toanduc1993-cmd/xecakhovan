/**
 * lib/route_template.js — Xuất .xlsx mẫu import TUYẾN (nút "Tải mẫu" màn Quản lý tuyến).
 *
 * Bê nguyên khuôn lib/line_template.js: tái dùng load_aspose + make_styles của file đó,
 * chỉ khác bộ cột (ROUTE_COLUMNS) + khối HƯỚNG DẪN (ROUTE_NOTES) + tên sheet.
 * Tách render(Cell, rows) khỏi build_buffer để test trên macOS (tiêm fake Cell).
 */
const { load_aspose, make_styles } = require('./line_template');
const { ROUTE_COLUMNS, ROUTE_NOTES } = require('./route_import');

/** Vẽ workbook từ rows (keyed theo ROUTE_COLUMNS.key). Trả Cell.Workbook. */
function render(Cell, rows) {
    rows = rows || [];
    const wb = new Cell.Workbook();
    const ws = wb.getWorksheets().get(0);
    ws.setName('Tuyến viếng thăm');
    const cells = ws.getCells();
    const st = make_styles(Cell, wb);
    const ncols = ROUTE_COLUMNS.length;

    ROUTE_COLUMNS.forEach((c, j) => cells.setColumnWidth(j, c.width || 20));

    ROUTE_COLUMNS.forEach((c, j) => {
        const cell = cells.get(0, j);
        cell.putValue(c.label);
        cell.setStyle(st.header);
    });
    cells.setRowHeight(0, 32);

    rows.forEach((row, i) => {
        ROUTE_COLUMNS.forEach((c, j) => {
            const cell = cells.get(i + 1, j);
            const v = row[c.key];
            if (v !== null && v !== undefined && v !== '') cell.putValue(v);
            cell.setStyle(st.body);
        });
    });

    let nr = rows.length + 2;
    ROUTE_NOTES.forEach((line, idx) => {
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

module.exports = { render, build_buffer };
