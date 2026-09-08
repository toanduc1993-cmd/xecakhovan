/**
 * lib/points_template.js — C2: .xlsx mẫu import ĐIỂM BÁN theo loại (nút "Tải mẫu" ở màn
 * Quản lý điểm bán / Quản lý điểm bán VNPOST). Cột = header import_points (HEADER_MAP);
 * VNPOST thêm bắt buộc "Mã điểm VNPOST" (6 số). Tái dùng load_aspose + make_styles.
 */
const { load_aspose, make_styles } = require('./line_template');
const { templateHeaders } = require('./import_points');

const NOTES = {
    btnet: ['HƯỚNG DẪN', '- Mỗi dòng = 1 điểm bán. "Mã khách hàng" + "Khách hàng" bắt buộc; trùng mã → bỏ qua.', '- Quy trình: chọn file → XEM TRƯỚC → xác nhận nhập. Điểm import ở màn này là loại BTNET.'],
    vnpost: ['HƯỚNG DẪN', '- Mỗi dòng = 1 điểm bán VNPOST. "Mã điểm VNPOST" và "Khách hàng" bắt buộc.', '- "Mã điểm VNPOST" CHÍNH LÀ Mã KH: bắt đầu bằng 6 chữ số, có thể kèm hậu tố (445250 hoặc 445250.HA); không trùng điểm khác. Hệ thống KHÔNG sinh mã riêng.', '- Quy trình: chọn file → XEM TRƯỚC → xác nhận nhập. Điểm import ở màn này tự gán loại VNPOST.'],
};

function render(Cell, posType) {
    const headers = templateHeaders(posType);
    const wb = new Cell.Workbook();
    const ws = wb.getWorksheets().get(0);
    ws.setName(posType === 'vnpost' ? 'Điểm bán VNPOST' : 'Điểm bán');
    const cells = ws.getCells();
    const st = make_styles(Cell, wb);
    headers.forEach((h, j) => { cells.setColumnWidth(j, 18); const cell = cells.get(0, j); cell.putValue(h); cell.setStyle(st.header); });
    cells.setRowHeight(0, 32);
    let nr = 3;
    for (const [idx, line] of (NOTES[posType] || NOTES.btnet).entries()) {
        const cell = cells.get(nr, 0);
        cell.putValue(line);
        cell.setStyle(idx === 0 ? st.noteTitle : st.note);
        if (headers.length > 1) cells.merge(nr, 0, 1, headers.length);
        nr++;
    }
    return wb;
}

function build_buffer(posType, opts = {}) {
    const Cell = opts._cell || load_aspose();
    if (!Cell) return null;
    const wb = render(Cell, posType === 'vnpost' ? 'vnpost' : 'btnet');
    return Buffer.from(wb.save(Cell.SaveFormat.Xlsx));
}

module.exports = { render, build_buffer, NOTES };
