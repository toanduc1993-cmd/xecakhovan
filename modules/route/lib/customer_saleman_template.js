/**
 * lib/customer_saleman_template.js — C1: .xlsx mẫu "Import gán điểm bán theo Sale"
 * (nút "Tải mẫu" màn Quản lý điểm bán theo Sale). Bê khuôn route_template: tái dùng
 * load_aspose + make_styles của line_template; render(Cell, rows) tách khỏi build_buffer để test.
 */
const { load_aspose, make_styles } = require('./line_template');

const ASSIGN_COLUMNS = [
    { key: 'code', label: 'Mã KH', width: 20 },
    { key: 'username', label: 'Username sale', width: 24 },
];
const ASSIGN_HEADER_ALIASES = { 'Mã KH': 'code', 'Mã khách hàng': 'code', 'Username sale': 'username', 'Username': 'username', 'Tài khoản sale': 'username' };
const ASSIGN_NOTES = [
    'HƯỚNG DẪN',
    '- Mỗi dòng = 1 cặp (Mã KH, Username sale). Mã KH = mã ở màn Quản lý điểm bán; Username = tài khoản đăng nhập App của sale.',
    '- Cặp đã gán trước đó → bỏ qua. Không tìm thấy KH/sale → báo lỗi dòng đó, các dòng khác vẫn nhập.',
    '- Quy trình: chọn file → XEM TRƯỚC (chưa ghi) → bấm xác nhận mới ghi.',
];

/** Parse dòng Excel (header → giá trị) → { code, username } | null (dòng trống). */
function mapAssignRow(rowObj) {
    const r = {};
    for (const [h, key] of Object.entries(ASSIGN_HEADER_ALIASES)) {
        if (rowObj[h] != null && String(rowObj[h]).trim() !== '' && !r[key]) r[key] = String(rowObj[h]).trim();
    }
    if (!r.code && !r.username) return null;
    return { code: r.code || '', username: r.username || '' };
}

function render(Cell, rows) {
    rows = rows || [];
    const wb = new Cell.Workbook();
    const ws = wb.getWorksheets().get(0);
    ws.setName('Gán điểm bán theo Sale');
    const cells = ws.getCells();
    const st = make_styles(Cell, wb);
    const ncols = ASSIGN_COLUMNS.length;
    ASSIGN_COLUMNS.forEach((c, j) => cells.setColumnWidth(j, c.width || 20));
    ASSIGN_COLUMNS.forEach((c, j) => { const cell = cells.get(0, j); cell.putValue(c.label); cell.setStyle(st.header); });
    cells.setRowHeight(0, 32);
    rows.forEach((row, i) => {
        ASSIGN_COLUMNS.forEach((c, j) => {
            const cell = cells.get(i + 1, j);
            const v = row[c.key];
            if (v !== null && v !== undefined && v !== '') cell.putValue(v);
            cell.setStyle(st.body);
        });
    });
    let nr = rows.length + 2;
    ASSIGN_NOTES.forEach((line, idx) => {
        const cell = cells.get(nr, 0);
        cell.putValue(line);
        cell.setStyle(idx === 0 ? st.noteTitle : st.note);
        if (ncols > 1) cells.merge(nr, 0, 1, ncols);
        nr++;
    });
    return wb;
}

function build_buffer(rows, opts = {}) {
    const Cell = opts._cell || load_aspose();
    if (!Cell) return null;
    const wb = render(Cell, rows);
    return Buffer.from(wb.save(Cell.SaveFormat.Xlsx));
}

module.exports = { ASSIGN_COLUMNS, ASSIGN_HEADER_ALIASES, ASSIGN_NOTES, mapAssignRow, render, build_buffer };
