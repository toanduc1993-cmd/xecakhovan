/**
 * Mẫu in mặc định "Phiếu xuất kho 03 liên" theo mẫu PX.10009999.2610.0077 của đối tác (YCBS-01 §7.2, SPEC-ycbs01 §8.2).
 * Chỉ là MẪU KHỞI ĐẦU: install() tạo bản ghi res_printable trỏ tới file .xlsx sinh từ đây nếu chưa có; sửa / thay ở
 * Cài đặt hệ thống → Mẫu In (khối "Đơn vị lưu ý" và chữ trên mẫu sửa được không cần lập trình).
 *
 * Sinh lại file:  node modules/xeca-khovan/print-templates/phieu-xuat-kho.js   (Linux x64 — trong vùng chứa dựng từ Dockerfile)
 * Dữ liệu in: lib/px.js buildPx (kv_document.data). Ô COPY_CELL ghi "Liên x/3 · Bộ i/n" (lib/px.js — nhân 03 sheet).
 * Không có cột lô, không in mã QR. Phông Tinos (print-templates/fonts — YCBS-03 gói A).
 *
 * Bố cục (YCBS-03 gói A, góp ý 01/12/2026): LƯỚI 40 CỘT BẰNG NHAU phủ hết chiều ngang A4 nằm ngang (vừa 1 trang ngang); mọi cột
 * của bảng và 5 cột chữ ký là vùng gộp trên lưới -> năm cột chữ ký chia đều (8 ô lưới mỗi cột), tên chức danh và "(Ký, ghi rõ họ
 * tên)" căn giữa cùng cột. Dòng hàng cao cố định (chữ không chạm đường kẻ); tên dài tự thu nhỏ cho vừa một dòng. Mỗi đường kẻ của
 * bảng vẽ đúng một lần (phải + dưới cho mọi ô, trái cho cột đầu, trên cho hàng tiêu đề) -> cùng một độ đậm.
 */
const path = require('path');

const FILE = path.join(__dirname, 'phieu-xuat-kho.xlsx');
const NAME = 'Phiếu xuất kho 03 liên (mẫu mặc định)';
const FONT = 'Tinos';
const FONT_SIZE = 12;
const GRID = 40;           // số cột lưới
const GRID_PX = 31;        // độ rộng một cột lưới (điểm ảnh) — tổng 1240 px; "vừa 1 trang ngang" quyết định tỉ lệ in
const HEADER_ROW = 12;     // hàng tiêu đề bảng (lặp ở trang sau)
const ITEMS_ROW = 13;      // dòng hàng (bộ in của lõi chèn / chép thêm dòng từ đây)
const TOTAL_ROW = 14;
const ITEM_HEIGHT = 19;    // điểm — chữ cỡ 12 không chạm đường kẻ
const FOOTER_LAST_ROW = 23; // hàng cuối của khối cuối phiếu (tên người lập)
// Định dạng số có điều kiện: in dấu chấm phân cách nghìn như chữ. Bộ in của lõi đổi chuỗi "45.000" thành số 45 (lỗi in Giá trước
// YCBS-03), nên Giá / Tiền của dòng hàng truyền số nguyên đồng (lib/px.js); từ 1 tỷ đồng truyền sẵn chuỗi có dấu chấm.
const VND_FORMAT = '[>=1000000]#\\.000\\.000;[>=1000]#\\.000;0';
// Số lượng, trọng lượng nguyên in dấu chấm phân cách nghìn ("1.396" — góp ý 01/12/2026); số lẻ là chuỗi "1.396,5" (lib/tokhai.js qtyCell).
const QTY_FORMAT = VND_FORMAT;
// Chân trang mọi trang (góp ý 01/12/2026 mục 1): tên sheet = "<mã phiếu> · Liên n" (lib/px.js copies), số trang đánh lại từ 1 mỗi liên;
// &N = tổng số trang của liên nhờ tuỳ chọn copy_page_total của bộ in (READ_OPTIONS).
// Phông Tinos ghi rõ (thiếu thì Aspose dùng phông mặc định, PDF có phông khác Tinos).
const FOOTER = '&"Tinos,Regular"&9&A · Trang &P/&N';

/** Chỉ số cột (0..) -> chữ cột Excel. */
function col(i){
    let s = '';
    for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
    return s;
}

// Cột của bảng: [khoá dữ liệu, tiêu đề, ô lưới bắt đầu, số ô lưới, kiểu]. Tổng 40 ô lưới.
const TABLE = [
    ['index', 'STT', 0, 2, {center: true}],
    ['code', 'Mã hàng hoá', 2, 3, {shrink: true}],
    ['name', 'Tên hàng hoá', 5, 14, {shrink: true}],
    ['packs', 'Số kiện hàng', 19, 4, {shrink: true}],
    ['weight_cell', 'Trọng lượng (kg)', 23, 3, {right: true, number: QTY_FORMAT}],
    ['unit', 'ĐVT', 26, 2, {center: true, shrink: true}],
    ['qty_cell', 'Số lượng', 28, 3, {right: true, number: QTY_FORMAT}],
    ['price_cell', 'Giá', 31, 3, {right: true, number: VND_FORMAT}],
    ['amount_cell', 'Tiền', 34, 3, {right: true, number: VND_FORMAT}],
    ['expired_date', 'HSD', 37, 3, {center: true}],
];
const at = (key, row) => `${col(TABLE.find(t => t[0] === key)[2])}${row}`;
// Năm cột chữ ký chia đều: 8 ô lưới mỗi cột.
const SIGN = ['Đơn vị nhận hàng', 'Đơn vị giao hàng', 'Người lập', 'Kế toán', 'Thủ kho'];
const SIGN_SPAN = GRID / SIGN.length;
const FIELD_LABEL_SPAN = 5;
const COPY_CELL = `${col(26)}1`;

/**
 * YCBS-03 §2.2 mục 4–5: bỏ cột "Mã vụ việc"; "Người nhận" và "Số điện thoại" hai dòng riêng; Giá / Tiền căn phải; số lượng,
 * trọng lượng in dạng chữ ("26,25"); dòng mã số thuế trống khi kho chưa khai (không in "MST:"); ≤ 15 dòng hàng vừa một trang,
 * nhiều hơn thì sang trang và lặp hàng tiêu đề bảng. Ô dùng format '{}' được ghi nguyên chuỗi (giữ số 0 đầu của số điện thoại).
 */
const DEFINITION = [
    {cell: 'A1', value: 'header.name'}, {cell: 'A2', value: 'header.address'},
    {cell: `${col(26)}2`, value: 'reprint_text'},
    {cell: 'A3', value: 'header.tax_text', format: '{}'},
    {cell: 'A5', value: 'no', format: 'Mã phiếu xuất: {}'},
    {cell: `${col(14)}5`, value: 'issued_text', format: 'Ngày giờ in: {}'},
    {cell: `${col(27)}5`, value: 'issued_text', format: 'Thời gian xuất: {}'},
    {cell: `${col(FIELD_LABEL_SPAN)}6`, value: 'receiver_unit'}, {cell: `${col(FIELD_LABEL_SPAN)}7`, value: 'receiver_address'},
    {cell: `${col(FIELD_LABEL_SPAN)}8`, value: 'receiver_name', format: '{}'},
    {cell: `${col(FIELD_LABEL_SPAN)}9`, value: 'receiver_phone', format: '{}'},
    {cell: `${col(FIELD_LABEL_SPAN)}10`, value: 'description'},
    // Không định dạng '{}' (như bản đang chạy): tắt số kiện -> số thùng (số); bật -> lib/px.js packsCell.
    {cell: at('packs', TOTAL_ROW), value: 'total_packs'}, {cell: at('weight_cell', TOTAL_ROW), value: 'total_weight', format: '{}'},
    {cell: at('qty_cell', TOTAL_ROW), value: 'total_qty', format: '{}'}, {cell: at('amount_cell', TOTAL_ROW), value: 'total_amount', format: '{}'},
    {cell: `${col(6)}16`, value: 'total_words'},
    {cell: `${col(2 * SIGN_SPAN)}${FOOTER_LAST_ROW}`, value: 'prepared_by'},
    {cell: `A${ITEMS_ROW}`, value: 'lines', cols: TABLE.map(([key, , start]) => [col(start), key])},
];

/**
 * Tuỳ chọn của bộ in (core/db/models/excel-worker.js keepFooter, quyết định 01/12/2026): khối cuối phiếu (từ "Số tiền bằng chữ" tới
 * tên người lập) không đủ chỗ trên trang chứa dòng Tổng thì ngắt trang sao cho khối đó đi cùng 3 dòng hàng cuối và dòng Tổng.
 * install() ghi vào res_printable.read_options của mẫu mặc định.
 */
const READ_OPTIONS = {keep_footer: {lines: `A${ITEMS_ROW}`, last_row: FOOTER_LAST_ROW, min_lines: 3}, copy_page_total: true};

function build(Cell, out = FILE){
    const {TextAlignmentType, BorderType, CellBorderType, Color, PaperSizeType, PageOrientationType} = Cell;
    const wb = new Cell.Workbook();
    const ws = wb.getWorksheets().get(0);
    ws.setName('Lien 1');
    const cells = ws.getCells();
    const style = ({bold, size, italic, center, right, wrap, shrink, number, borders = {}} = {}) => {
        const s = wb.createStyle();
        s.getFont().setName(FONT);
        s.getFont().setSize(size || FONT_SIZE);
        if (bold) s.getFont().setIsBold(true);
        if (italic) s.getFont().setIsItalic(true);
        if (center) s.setHorizontalAlignment(TextAlignmentType.Center);
        if (right) s.setHorizontalAlignment(TextAlignmentType.Right);
        s.setVerticalAlignment(TextAlignmentType.Center);
        if (wrap) s.setIsTextWrapped(true);
        if (shrink) s.setShrinkToFit(true);
        if (number) s.setCustom(number);
        for (const [side, bt] of [['top', BorderType.TopBorder], ['bottom', BorderType.BottomBorder], ['left', BorderType.LeftBorder],
            ['right', BorderType.RightBorder]]){
            if (borders[side]) s.setBorder(bt, CellBorderType.Thin, Color.Black);
        }
        return s;
    };
    /** Ô / vùng gộp trên lưới: [hàng (1..), ô lưới bắt đầu, số ô lưới]. */
    const put = (row, start, span, text, opts = {}) => {
        const c = cells.get(row - 1, start);
        if (text !== undefined) c.putValue(text);
        c.setStyle(style(opts));
        if (span > 1) cells.merge(row - 1, start, 1, span);
    };
    /** Một ô của bảng: đường kẻ phải + dưới trên mọi ô lưới của vùng, trái ở cột đầu bảng, trên ở hàng tiêu đề. */
    const tableCell = (row, start, span, text, opts = {}) => {
        for (let i = start; i < start + span; i++){
            const borders = {bottom: true, top: row === HEADER_ROW, left: i === 0, right: i === start + span - 1};
            const c = cells.get(row - 1, i);
            if (i === start && text !== undefined) c.putValue(text);
            c.setStyle(style(Object.assign({}, opts, {borders})));
        }
        if (span > 1) cells.merge(row - 1, start, 1, span);
    };

    for (let i = 0; i < GRID; i++) cells.setColumnWidthPixel(i, GRID_PX);

    put(1, 0, 26, '', {bold: true});
    put(1, 26, 14, '', {bold: true, right: true});
    put(2, 0, 26, '');
    put(2, 26, 14, '', {bold: true, right: true});
    put(3, 0, 26, '');
    put(4, 0, GRID, 'PHIẾU XUẤT KHO', {bold: true, center: true, size: 16});
    put(5, 0, 14, '', {bold: true});
    put(5, 14, 13, '', {italic: true, center: true});
    put(5, 27, 13, '', {right: true});
    ['Đơn vị nhận hàng:', 'Địa chỉ:', 'Người nhận:', 'Số điện thoại:', 'Diễn giải:'].forEach((label, k) => {
        put(6 + k, 0, FIELD_LABEL_SPAN, label);
        put(6 + k, FIELD_LABEL_SPAN, GRID - FIELD_LABEL_SPAN, '', {shrink: true});
    });
    for (const [, label, start, span] of TABLE) tableCell(HEADER_ROW, start, span, label, {bold: true, center: true, wrap: true});
    for (const [, , start, span, opts] of TABLE) tableCell(ITEMS_ROW, start, span, '', opts);
    // Dòng tổng: "Tổng" gộp STT + Mã + Tên; các ô số căn phải.
    tableCell(TOTAL_ROW, 0, TABLE[3][2], 'Tổng', {bold: true, center: true});
    for (const [key, , start, span] of TABLE.slice(3)){
        const sum = {packs: {center: true}, weight_cell: {right: true}, qty_cell: {right: true}, amount_cell: {right: true}}[key];
        tableCell(TOTAL_ROW, start, span, sum ? '' : undefined, Object.assign({bold: true}, sum || {}));
    }
    put(16, 0, 6, 'Số tiền bằng chữ:', {bold: true});
    put(16, 6, GRID - 6, '', {italic: true, shrink: true});
    put(17, 0, GRID, 'Đơn vị lưu ý: bên nhận kiểm đếm đủ số kiện, số lượng và hạn sử dụng trước khi ký; ghi rõ họ tên người nhận.',
        {italic: true, shrink: true});
    put(18, 4 * SIGN_SPAN, SIGN_SPAN, 'Ngày ...... tháng ...... năm ......', {italic: true, center: true});
    SIGN.forEach((text, k) => {
        put(19, k * SIGN_SPAN, SIGN_SPAN, text, {bold: true, center: true});
        put(20, k * SIGN_SPAN, SIGN_SPAN, '(Ký, ghi rõ họ tên)', {italic: true, center: true, size: 10});
    });
    put(FOOTER_LAST_ROW, 2 * SIGN_SPAN, SIGN_SPAN, '', {bold: true, center: true});

    const heights = {1: 17, 2: 17, 3: 17, 4: 26, 5: 17, 11: 6, [HEADER_ROW]: 32, [ITEMS_ROW]: ITEM_HEIGHT, [TOTAL_ROW]: ITEM_HEIGHT,
        15: 6, 16: 17, 17: 17, 18: 17, 19: 17, 20: 15, 21: 20, 22: 20, [FOOTER_LAST_ROW]: 17};
    for (let r = 6; r <= 10; r++) heights[r] = 17;
    for (const [r, h] of Object.entries(heights)) cells.setRowHeight(Number(r) - 1, h);

    const ps = ws.getPageSetup();
    ps.setPaperSize(PaperSizeType.PaperA4);
    ps.setOrientation(PageOrientationType.Landscape);
    ps.setTopMargin(1.0);
    ps.setBottomMargin(1.4);
    ps.setFooterMargin(0.5);
    ps.setFooter(1, FOOTER);
    ps.setFirstPageNumber(1);
    ps.setLeftMargin(1.0);
    ps.setRightMargin(1.0);
    // Vừa 1 trang ngang (dùng hết chiều ngang trừ lề), số trang dọc tự động; lặp hàng tiêu đề bảng ở trang sau.
    ps.setFitToPagesWide(1);
    ps.setFitToPagesTall(0);
    ps.setPrintTitleRows(`$${HEADER_ROW}:$${HEADER_ROW}`);
    wb.save(out);
    return out;
}

module.exports = {FILE, NAME, DEFINITION, READ_OPTIONS, FOOTER, QTY_FORMAT, TABLE, ITEMS_ROW, HEADER_ROW, TOTAL_ROW, FOOTER_LAST_ROW, ITEM_HEIGHT, VND_FORMAT, FONT, FONT_SIZE, GRID,
    COPY_CELL, SIGN, SIGN_SPAN, col, build};

if (require.main === module){
    console.log('Đã tạo', build(require('aspose.cells.node')));
}
