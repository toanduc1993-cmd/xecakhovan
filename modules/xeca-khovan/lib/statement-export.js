/**
 * Xuất bảng kê tháng ra Excel (YCBS-03 §3.3 mục 5–6, SPEC-ycbs03-goi-B §2.4).
 * Dòng dựng từ ĐÚNG kết quả billing.statementLines (cùng bộ lọc với màn hình) -> tệp khớp từng dòng và dòng tổng với màn hình.
 * Chỉ có đơn giá / tiền của quan hệ của bảng kê. Tệp .xlsx tạo bằng aspose.cells.node (thư viện đã có; chỉ chạy trên Linux x64).
 */
const {periodText} = require('./billing');

const REL_TEXT = {btcom_xeca: 'XECA – BTCOM', xeca_partner: 'XECA – đối tác'};
const STATUS_TEXT = {provisional: 'Tạm tính', draft: 'Nháp', closed: 'Đã chốt, chờ xác nhận', confirmed: 'Đã xác nhận',
    disputed: 'Có khiếu nại', auto_accepted: 'Chấp thuận (quá 05 ngày)'};
// stock_in: lượt chính từ 01/12/2026 (SPEC-ycbs03-goi-B §2.7); delivered: lượt cũ còn trong kỳ đã chốt.
const KIND_TEXT = {stock_in: 'Nhập kho trung chuyển', delivered: 'Giao thành công', redelivery: 'Giao lại (từ lần 2)',
    returned: 'Trả về kho', adjustment: 'Điều chỉnh'};

/**
 * Cột bảng chi tiết — cùng thứ tự trên màn hình và trong tệp. Dòng nhập kho (chặng 1): số tờ khai, mã phiếu chuyển kho,
 * kho trung chuyển. Mã phiếu xuất kho và bưu điện nhận chỉ cho lượt phụ ở b18 (chặng 2). Số kiện: YCBS-03 Gói C (khi bật số kiện).
 */
const COLUMNS = [
    {key: 'date', label: 'Ngày', width: 11},
    {key: 'code', label: 'Mã yêu cầu', width: 19},
    {key: 'kind', label: 'Loại lượt', width: 20},
    {key: 'tokhai_no', label: 'Số tờ khai gửi hàng', width: 18},
    {key: 'transfer_code', label: 'Mã phiếu chuyển kho Lilog', width: 18},
    {key: 'hub_name', label: 'Kho trung chuyển', width: 22},
    {key: 'out_code', label: 'Mã phiếu xuất kho Lilog', width: 18},
    {key: 'drop_name', label: 'Bưu điện nhận', width: 22},
    {key: 'packs', label: 'Số kiện', width: 8},
    {key: 'weight_kg', label: 'Khối lượng tính phí (kg)', width: 14, format: '#,##0.0'},
    {key: 'price', label: 'Đơn giá (đồng/kg)', width: 12, format: '#,##0'},
    {key: 'amount', label: 'Thành tiền (đồng)', width: 15, format: '#,##0'},
    {key: 'note', label: 'Ghi chú', width: 28},
];

/** Cột theo thiết lập số kiện: tắt xeca-khovan.packs.enabled thì không có cột "Số kiện" (màn hình và tệp Excel). */
const columnsFor = packsOn => COLUMNS.filter(c => packsOn || c.key !== 'packs');

/** 'YYYY-MM-DD' -> 'DD/MM/YYYY' */
function dmy(ymd){
    if (!ymd) return '';
    const [y, m, d] = String(ymd).split('-');
    return `${d}/${m}/${y}`;
}

const num = v => (v == null || v === '' ? null : Number(v));

/** Một dòng bảng kê (kết quả statementLines) -> dòng hiển thị / xuất tệp. */
function rowOf(l){
    const leg1 = Number(l.leg) === 1;
    const leg2 = Number(l.leg) === 2;
    return {
        date: dmy(l.occurred_date),
        code: l.code || '',
        kind: KIND_TEXT[l.kind] || l.kind,
        tokhai_no: leg1 ? l.tokhai_no || '' : '',
        transfer_code: leg1 ? l.source_inv_code || '' : '',
        hub_name: l.hub_name || '',
        out_code: leg2 ? l.source_inv_code || '' : '',
        drop_name: leg2 ? l.drop_name || '' : '',
        packs: l.packs == null ? null : Number(l.packs), // YCBS-03 Gói C: số kiện Lilog (kv_mv_charge_month.packs)
        weight_kg: num(l.weight_kg),
        price: num(l.price),
        amount: num(l.amount),
        note: l.note || '',
    };
}

/** Kết quả statementLines -> {title, filter_text, columns, rows, totals}. */
function buildSheet(detail, {partyName} = {}){
    const st = detail.statement;
    const f = detail.filters || {};
    const party = partyName || st.party || (st.relation === 'xeca_partner' ? 'Chưa xác định đối tác' : 'Chưa xác định chủ hàng');
    const filters = [
        f.from && `từ ngày ${dmy(f.from)}`, f.to && `đến ngày ${dmy(f.to)}`, f.kind && `loại lượt: ${KIND_TEXT[f.kind]}`,
        f.q && `tìm: "${f.q}"`,
    ].filter(Boolean);
    return {
        title: `BẢNG KÊ ${REL_TEXT[st.relation] || st.relation} · ${party} · KỲ ${periodText(st.period)} · ${STATUS_TEXT[st.status] || st.status}`,
        filter_text: filters.length ? `Lọc: ${filters.join(', ')}` : 'Toàn bộ dòng của kỳ',
        columns: columnsFor(!!detail.packs_enabled),
        rows: detail.lines.map(rowOf),
        totals: {count: detail.count, total_kg: detail.total_kg, total: detail.total, total_words: detail.total_words},
    };
}

/** Nạp aspose.cells.node; null nếu không có hoặc là bản giả (máy không phải Linux). */
function loadAspose(){
    let Cell;
    try {
        Cell = require('aspose.cells.node');
    } catch (e){
        return null;
    }
    if (!Cell || Cell.__localStub || !Cell.Workbook) return null;
    return Cell;
}

/**
 * Bảng (buildSheet) -> Buffer .xlsx. Dòng 0: tiêu đề; dòng 1: bộ lọc; dòng 3: tiêu đề cột; tiếp theo là dữ liệu; sau đó dòng tổng
 * và dòng số tiền bằng chữ. opts._cell: tiêm aspose giả cho kiểm thử. Không có Aspose thì báo lỗi rõ ràng.
 */
function toXlsx(sheet, opts = {}){
    const Cell = opts._cell || loadAspose();
    if (!Cell) throw new Error('Máy chủ thiếu thư viện xuất Excel (aspose.cells.node chỉ chạy trên Linux x64)');
    const wb = new Cell.Workbook();
    const ws = wb.getWorksheets().get(0);
    ws.setName('Bảng kê');
    const cells = ws.getCells();
    const bold = wb.createStyle();
    bold.getFont().setIsBold(true);
    const styleOf = (format, isBold) => {
        const s = wb.createStyle();
        if (format){ try { s.setCustom(format); } catch (e){ /* định dạng số tùy chọn */ } }
        if (isBold) s.getFont().setIsBold(true);
        return s;
    };
    const fmt = new Map(sheet.columns.map(c => [c.key, styleOf(c.format, false)]));
    const fmtBold = new Map(sheet.columns.map(c => [c.key, styleOf(c.format, true)]));
    const put = (r, c, v, style) => {
        const cell = cells.get(r, c);
        if (v !== null && v !== undefined && v !== '') cell.putValue(v);
        if (style) cell.setStyle(style);
    };

    const headStyle = wb.createStyle();
    headStyle.getFont().setIsBold(true);
    try { headStyle.setIsTextWrapped(true); } catch (e){ /* xuống dòng tùy chọn */ }
    sheet.columns.forEach((c, j) => cells.setColumnWidth(j, c.width || 15));
    put(0, 0, sheet.title, bold);
    put(1, 0, sheet.filter_text);
    const head = 3;
    sheet.columns.forEach((c, j) => put(head, j, c.label, headStyle));
    try { cells.setRowHeight(head, 30); } catch (e){ /* chiều cao tùy chọn */ }
    sheet.rows.forEach((row, i) => sheet.columns.forEach((c, j) => put(head + 1 + i, j, row[c.key], fmt.get(c.key))));
    const tr = head + 1 + sheet.rows.length;
    const col = key => sheet.columns.findIndex(c => c.key === key);
    put(tr, 0, `Tổng cộng: ${sheet.totals.count} lượt`, bold);
    put(tr, col('weight_kg'), sheet.totals.total_kg, fmtBold.get('weight_kg'));
    put(tr, col('amount'), sheet.totals.total, fmtBold.get('amount'));
    put(tr + 1, 0, `Bằng chữ: ${sheet.totals.total_words}`);
    return Buffer.from(wb.save(Cell.SaveFormat.Xlsx));
}

/** Tên tệp: bang-ke-<quan hệ>-<kỳ>.xlsx (không dấu, không khoảng trắng). */
function fileName(st){
    return `bang-ke-${st.relation === 'xeca_partner' ? 'doi-tac' : 'btcom'}-${st.period}.xlsx`;
}

module.exports = {COLUMNS, columnsFor, KIND_TEXT, REL_TEXT, STATUS_TEXT, dmy, rowOf, buildSheet, loadAspose, toXlsx, fileName};
