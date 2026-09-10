/**
 * lib/points_convert_template.js — Import CHUYỂN LOẠI điểm bán sang VNPOST (nút "Import chuyển loại"
 * ở chế độ Điểm bán VNPOST, 08/09): KH tạo trước khi tách loại đang nằm ở BTNET → đổi sang VNPOST
 * + gán "Mã điểm VNPOST" hàng loạt. Bám khuôn customer_saleman_template (2 cột, dry-run xem trước).
 */
const { load_aspose, make_styles } = require('./line_template');

const CONVERT_COLUMNS = [
    { key: 'code', label: 'Mã KH', width: 20 },
    { key: 'external_code', label: 'Mã điểm VNPOST', width: 22 },
];
const CONVERT_HEADER_ALIASES = { 'Mã KH': 'code', 'Mã khách hàng': 'code', 'Mã điểm VNPOST': 'external_code', 'Mã điểm': 'external_code', 'Mã VNPOST': 'external_code' };
const CONVERT_NOTES = [
    'HƯỚNG DẪN',
    '- Mỗi dòng = 1 điểm bán ĐÃ CÓ trong hệ thống (Mã KH ở màn Quản lý điểm bán) cần chuyển sang loại VNPOST.',
    '- "Mã điểm VNPOST" bắt đầu bằng 6 chữ số, có thể kèm hậu tố (445250 hoặc 445250.HA), không trùng điểm khác. Sau khi chuyển, Mã KH = Mã điểm VNPOST.',
    '- Để trống "Mã điểm VNPOST" nếu Mã KH hiện tại đã đúng dạng đó (ví dụ 000010, 000010.HA) → giữ nguyên mã.',
    '- Điểm đã là VNPOST: cùng mã → bỏ qua; mã khác → đổi Mã KH + mã điểm. Không tìm thấy Mã KH → báo lỗi dòng đó, dòng khác vẫn chuyển.',
    '- Quy trình: chọn file → XEM TRƯỚC (chưa ghi) → bấm xác nhận mới ghi. Không tạo điểm bán mới ở đây (dùng nút Import).',
];

/** Parse dòng Excel (header → giá trị) → { code, external_code } | null (dòng trống). */
function mapConvertRow(rowObj) {
    const r = {};
    for (const [h, key] of Object.entries(CONVERT_HEADER_ALIASES)) {
        if (rowObj[h] != null && String(rowObj[h]).trim() !== '' && !r[key]) r[key] = String(rowObj[h]).trim();
    }
    if (!r.code && !r.external_code) return null;
    return { code: r.code || '', external_code: r.external_code || '' };
}

function render(Cell, rows) {
    rows = rows || [];
    const wb = new Cell.Workbook();
    const ws = wb.getWorksheets().get(0);
    ws.setName('Chuyển loại sang VNPOST');
    const cells = ws.getCells();
    const st = make_styles(Cell, wb);
    const ncols = CONVERT_COLUMNS.length;
    CONVERT_COLUMNS.forEach((c, j) => cells.setColumnWidth(j, c.width || 20));
    CONVERT_COLUMNS.forEach((c, j) => { const cell = cells.get(0, j); cell.putValue(c.label); cell.setStyle(st.header); });
    cells.setRowHeight(0, 32);
    rows.forEach((row, i) => {
        CONVERT_COLUMNS.forEach((c, j) => {
            const cell = cells.get(i + 1, j);
            const v = row[c.key];
            if (v !== null && v !== undefined && v !== '') cell.putValue(v);
            cell.setStyle(st.body);
        });
    });
    let nr = rows.length + 2;
    CONVERT_NOTES.forEach((line, idx) => {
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

module.exports = { CONVERT_COLUMNS, CONVERT_HEADER_ALIASES, CONVERT_NOTES, mapConvertRow, render, build_buffer };
