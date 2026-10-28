/**
 * Mẫu in mặc định "Phiếu xuất kho 03 liên" theo mẫu PX.10009999.2610.0077 của đối tác (YCBS-01 §7.2, SPEC-ycbs01 §8.2).
 * Chỉ là MẪU KHỞI ĐẦU: install() tạo bản ghi res_printable trỏ tới file .xlsx sinh từ đây nếu chưa có; sửa / thay ở
 * Cài đặt hệ thống → Mẫu In (khối "Đơn vị lưu ý" và chữ trên mẫu sửa được không cần lập trình).
 *
 * Sinh lại file:  node modules/xeca-khovan/print-templates/phieu-xuat-kho.js
 * Dữ liệu in: lib/px.js buildPx (kv_document.data). Ô H1 ghi "Liên x/3 · Bộ i/n" (lib/px.js COPY_CELL — nhân 03 sheet).
 * Không có cột lô, không in mã QR.
 */
const path = require('path');

const FILE = path.join(__dirname, 'phieu-xuat-kho.xlsx');
const NAME = 'Phiếu xuất kho 03 liên (mẫu mặc định)';
const ITEMS_ROW = 16;

const DEFINITION = [
    {cell: 'A1', value: 'header.name'}, {cell: 'A2', value: 'header.address'},
    {cell: 'A3', value: 'header.tax_id', format: 'MST: {}'},
    {cell: 'A6', value: 'issued_text', format: 'Ngày giờ in: {}'},
    {cell: 'A7', value: 'no', format: 'Mã phiếu xuất: {}'},
    {cell: 'G7', value: 'issued_text', format: 'Thời gian xuất: {}'},
    {cell: 'C8', value: 'receiver_unit'}, {cell: 'C9', value: 'receiver_address'},
    {cell: 'C10', value: 'receiver_contact', format: '{}'}, {cell: 'C11', value: 'description'},
    {cell: 'A12', value: 'reprint_text'},
    {cell: 'D17', value: 'total_packs'}, {cell: 'E17', value: 'total_weight'}, {cell: 'H17', value: 'total_qty'},
    {cell: 'J17', value: 'total_amount'},
    {cell: 'C19', value: 'total_words'},
    {cell: 'E27', value: 'prepared_by'},
    {cell: `A${ITEMS_ROW}`, value: 'lines', cols: [['A', 'index'], ['B', 'code'], ['C', 'name'], ['D', 'packs'], ['E', 'weight_kg'],
        ['F', 'unit'], ['G', 'kind'], ['H', 'qty'], ['I', 'price'], ['J', 'amount'], ['K', 'expired_date']]},
];

function build(Cell, out = FILE){
    const {TextAlignmentType, BorderType, CellBorderType, Color, PaperSizeType, PageOrientationType} = Cell;
    const wb = new Cell.Workbook();
    const ws = wb.getWorksheets().get(0);
    ws.setName('Lien 1');
    const cells = ws.getCells();
    const style = ({bold, size, italic, center, right, wrap, border} = {}) => {
        const s = wb.createStyle();
        s.getFont().setName('Times New Roman');
        s.getFont().setSize(size || 10);
        if (bold) s.getFont().setIsBold(true);
        if (italic) s.getFont().setIsItalic(true);
        if (center) s.setHorizontalAlignment(TextAlignmentType.Center);
        if (right) s.setHorizontalAlignment(TextAlignmentType.Right);
        s.setVerticalAlignment(TextAlignmentType.Center);
        if (wrap) s.setIsTextWrapped(true);
        if (border){
            for (const bt of [BorderType.TopBorder, BorderType.BottomBorder, BorderType.LeftBorder, BorderType.RightBorder]){
                s.setBorder(bt, CellBorderType.Thin, Color.Black);
            }
        }
        return s;
    };
    const put = (ref, text, st, merge) => {
        const c = cells.get(ref);
        if (text !== undefined) c.putValue(text);
        c.setStyle(st || style());
        if (merge){
            const [r, col, rows, cols] = merge;
            cells.merge(r, col, rows, cols);
        }
    };
    [5, 11, 26, 9, 9, 7, 8, 8, 10, 12, 10].forEach((w, i) => cells.setColumnWidth(i, w));

    put('A1', '', style({bold: true}), [0, 0, 1, 7]);
    put('H1', '', style({bold: true, right: true}), [0, 7, 1, 4]);
    put('A2', '', style({wrap: true}), [1, 0, 1, 7]);
    put('A3', '', style(), [2, 0, 1, 7]);
    put('A5', 'PHIẾU XUẤT KHO', style({bold: true, center: true, size: 16}), [4, 0, 1, 11]);
    put('A6', '', style({italic: true, center: true}), [5, 0, 1, 11]);
    put('A7', '', style({bold: true}), [6, 0, 1, 6]);
    put('G7', '', style(), [6, 6, 1, 5]);
    const field = (row, label) => {
        put(`A${row}`, label, style(), [row - 1, 0, 1, 2]);
        put(`C${row}`, '', style({wrap: true}), [row - 1, 2, 1, 9]);
    };
    field(8, 'Đơn vị nhận hàng:'); field(9, 'Địa chỉ:'); field(10, 'Người nhận / SĐT:'); field(11, 'Diễn giải:');
    put('A12', '', style({bold: true, center: true}), [11, 0, 1, 11]);
    ['STT', 'Mã hàng hoá', 'Tên hàng hoá', 'Số kiện hàng', 'Trọng lượng (kg)', 'ĐVT', 'Mã vụ việc', 'Số lượng', 'Giá', 'Tiền', 'HSD']
        .forEach((h, i) => put(`${'ABCDEFGHIJK'[i]}15`, h, style({bold: true, center: true, wrap: true, border: true})));
    cells.setRowHeight(14, 30);
    'ABCDEFGHIJK'.split('').forEach(c => put(`${c}${ITEMS_ROW}`, '', style({border: true, wrap: true, center: 'AFGK'.includes(c)})));
    put('A17', 'Tổng', style({bold: true, center: true, border: true}), [16, 0, 1, 3]);
    'BCFGIK'.split('').forEach(c => put(`${c}17`, undefined, style({border: true})));
    'DEHJ'.split('').forEach(c => put(`${c}17`, '', style({bold: true, border: true})));
    put('A19', 'Số tiền bằng chữ:', style({bold: true}), [18, 0, 1, 2]);
    put('C19', '', style({italic: true, wrap: true}), [18, 2, 1, 9]);
    put('A21', 'Đơn vị lưu ý: bên nhận kiểm đếm đủ số kiện, số lượng và hạn sử dụng trước khi ký; ghi rõ họ tên người nhận.',
        style({italic: true, wrap: true}), [20, 0, 1, 11]);
    cells.setRowHeight(20, 28);
    put('A23', 'Ngày ...... tháng ...... năm ......', style({italic: true, right: true}), [22, 0, 1, 11]);
    const sign = [['A', 0, 2, 'Đơn vị nhận hàng'], ['C', 2, 1, 'Đơn vị giao hàng'], ['E', 4, 2, 'Người lập'], ['G', 6, 2, 'Kế toán'], ['I', 8, 3, 'Thủ kho']];
    for (const [c, col, span, text] of sign){
        put(`${c}24`, text, style({bold: true, center: true}), [23, col, 1, span]);
        put(`${c}25`, '(Ký, ghi rõ họ tên)', style({italic: true, center: true, size: 9}), [24, col, 1, span]);
    }
    put('E27', '', style({bold: true, center: true}), [26, 4, 1, 2]);

    const ps = ws.getPageSetup();
    ps.setPaperSize(PaperSizeType.PaperA4);
    ps.setOrientation(PageOrientationType.Landscape);
    ps.setFitToPagesWide(1);
    ps.setFitToPagesTall(0);
    wb.save(out);
    return out;
}

module.exports = {FILE, NAME, DEFINITION, ITEMS_ROW, build};

if (require.main === module){
    console.log('Đã tạo', build(require('aspose.cells.node')));
}
