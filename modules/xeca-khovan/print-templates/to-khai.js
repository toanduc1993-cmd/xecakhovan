/**
 * Mẫu in mặc định "Tờ khai gửi hàng hóa" (SPEC §6.4). Chỉ là MẪU KHỞI ĐẦU: install() tạo bản ghi res_printable
 * trỏ tới file .xlsx sinh từ đây nếu chưa có; sau đó người dùng sửa/thay ở Cài đặt hệ thống → Mẫu In.
 *
 * Sinh lại file:  node modules/xeca-khovan/print-templates/to-khai.js
 * Dữ liệu in: kv_request.meta.tokhai (lib/tokhai.js) — xem kv.request._read_for_print.
 */
const path = require('path');

const FILE = path.join(__dirname, 'to-khai-gui-hang.xlsx');
const NAME = 'Tờ khai gửi hàng hóa 02 liên (mẫu mặc định)';
const ITEMS_ROW = 28; // dòng dữ liệu hàng — bị chèn thêm dòng khi nhiều mặt hàng
// Số lượng nguyên in dấu chấm phân cách nghìn (lib/tokhai.js qtyCell / INT_FORMAT — góp ý 01/12/2026 mục 2).
const {INT_FORMAT} = require('../lib/tokhai');
// Chân trang mọi trang: tên sheet = "<số tờ khai> · Liên n" (lib/tokhai.js copies), số trang đánh lại từ 1 mỗi liên.
const FOOTER = '&"Tinos,Regular"&9&A · Trang &P/&N';
// Bộ in thay &N bằng tổng số trang của từng liên (core/db/models/excel-worker.js, read_options.copy_page_total).
const READ_OPTIONS = {copy_page_total: true};

/**
 * Ánh xạ ô -> dữ liệu (cú pháp res_printable.definition). YCBS-01 §7.1: không có ô biển số (D09); dòng hàng theo số đã xuất,
 * có lô và hạn dùng; ô A3 ghi "Liên 1/2…" (lib/tokhai.js COPY_CELL — bản in nhân 02 sheet).
 */
const DEFINITION = [
    {cell: 'A1', value: 'carrier.name'},
    {cell: 'A6', value: 'no', format: 'Số: {}'},
    {cell: 'D6', value: 'issued_text', format: 'Lập lúc: {}'},
    {cell: 'H3', value: 'qrcode', format: 'qrcode:M1:3'},
    {cell: 'A7', value: 'reprint_text'},
    {cell: 'C9', value: 'sender.name'}, {cell: 'C10', value: 'sender.address'},
    // format '{}' = ghi nguyên chuỗi: bộ in đổi chuỗi toàn chữ số thành số (mất số 0 đầu của MST/CCCD/SĐT).
    {cell: 'C11', value: 'sender.id_no', format: '{}'}, {cell: 'C12', value: 'sender.phone', format: '{}'},
    {cell: 'C15', value: 'receiver.name'}, {cell: 'C16', value: 'receiver.address'},
    {cell: 'C17', value: 'receiver.id_no', format: '{}'}, {cell: 'C18', value: 'receiver.phone', format: '{}'},
    {cell: 'C21', value: 'carrier.name'}, {cell: 'C22', value: 'carrier.address'},
    {cell: 'C23', value: 'carrier.phone', format: '{}'}, {cell: 'C24', value: 'route'},
    // Số lượng / khối lượng in dạng chữ dấu phẩy thập phân (lib/tokhai.js printData — YCBS-03 gói A); '{}' = ghi nguyên chuỗi.
    {cell: 'E29', value: 'total_qty_text', format: '{}'}, {cell: 'F29', value: 'total_weight_text', format: '{}'},
    // YCBS-03 Gói C: tổng số kiện ở dòng tổng (cột lô trống ở dòng này); chưa bật số kiện thì ô trống.
    {cell: 'G29', value: 'total_packs_text', format: '{}'},
    {cell: 'A31', value: 'commitment'},
    {cell: `A${ITEMS_ROW}`, value: 'lines', cols: [['A', '$index'], ['B', 'code'], ['C', 'name'], ['D', 'unit'],
        ['E', 'qty_cell'], ['F', 'weight_cell'], ['G', 'lot'], ['H', 'expired_date']]},
];

/** Dựng file mẫu .xlsx bằng Aspose (Cell = require('aspose.cells.node')). */
function build(Cell, out = FILE){
    const {TextAlignmentType, BorderType, CellBorderType, Color, PaperSizeType, PageOrientationType} = Cell;
    const wb = new Cell.Workbook();
    const ws = wb.getWorksheets().get(0);
    ws.setName('To khai');
    const cells = ws.getCells();
    const style = ({bold, size, italic, center, right, wrap, border, number} = {}) => {
        const s = wb.createStyle();
        s.getFont().setName('Tinos');
        s.getFont().setSize(size || 11);
        if (bold) s.getFont().setIsBold(true);
        if (italic) s.getFont().setIsItalic(true);
        if (center) s.setHorizontalAlignment(TextAlignmentType.Center);
        if (right) s.setHorizontalAlignment(TextAlignmentType.Right);
        s.setVerticalAlignment(TextAlignmentType.Center);
        if (wrap) s.setIsTextWrapped(true);
        if (number) s.setCustom(number);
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
    [6, 13, 30, 8, 10, 11, 11, 12].forEach((w, i) => cells.setColumnWidth(i, w));

    put('A1', 'ĐƠN VỊ VẬN TẢI', style({bold: true, center: true, wrap: true}), [0, 0, 1, 3]);
    put('D1', 'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM', style({bold: true, center: true}), [0, 3, 1, 5]);
    put('A2', '(Đơn vị vận tải)', style({italic: true, center: true, size: 10}), [1, 0, 1, 3]);
    put('D2', 'Độc lập - Tự do - Hạnh phúc', style({bold: true, center: true}), [1, 3, 1, 5]);
    put('A4', 'TỜ KHAI GỬI HÀNG HÓA', style({bold: true, center: true, size: 16}), [3, 0, 1, 7]);
    put('A5', '(Hàng hóa ký gửi theo xe ô tô khách – Điều 68 Luật Đường bộ 2024)', style({italic: true, center: true}), [4, 0, 1, 7]);
    put('A3', '', style({bold: true, center: true}), [2, 0, 1, 6]);
    put('A6', 'Số:', style({center: true}), [5, 0, 1, 3]);
    put('D6', 'Lập lúc:', style({center: true}), [5, 3, 1, 5]);
    put('A7', '', style({bold: true, center: true}), [6, 0, 1, 8]);

    const section = (row, title) => put(`A${row}`, title, style({bold: true}), [row - 1, 0, 1, 8]);
    const field = (row, label) => {
        put(`A${row}`, label, style(), [row - 1, 0, 1, 2]);
        put(`C${row}`, '', style({wrap: true}), [row - 1, 2, 1, 6]);
    };
    section(8, 'I. NGƯỜI GỬI HÀNG');
    field(9, 'Tên tổ chức / cá nhân:'); field(10, 'Địa chỉ:'); field(11, 'Số định danh / MST:'); field(12, 'Điện thoại:');
    section(14, 'II. NGƯỜI NHẬN HÀNG');
    field(15, 'Tên tổ chức / cá nhân:'); field(16, 'Địa chỉ:'); field(17, 'Số định danh / MST:'); field(18, 'Điện thoại:');
    section(20, 'III. ĐƠN VỊ VẬN TẢI');
    field(21, 'Tên đơn vị:'); field(22, 'Địa chỉ:'); field(23, 'Điện thoại:'); field(24, 'Tuyến:');
    section(26, 'IV. HÀNG HÓA KÝ GỬI (theo số đã xuất kho)');
    ['STT', 'Mã hàng', 'Tên hàng', 'ĐVT', 'Số lượng', 'Khối lượng (kg)', 'Lô', 'Hạn dùng'].forEach((h, i) =>
        put(`${'ABCDEFGH'[i]}27`, h, style({bold: true, center: true, wrap: true, border: true})));
    ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].forEach(c =>
        put(`${c}${ITEMS_ROW}`, '', style({border: true, wrap: true, center: c === 'A' || c === 'D', right: c === 'E' || c === 'F',
            number: c === 'E' || c === 'F' ? INT_FORMAT : undefined})));
    put('A29', 'Tổng cộng', style({bold: true, center: true, border: true}), [28, 0, 1, 4]);
    ['B29', 'C29', 'D29', 'G29', 'H29'].forEach(r => put(r, undefined, style({border: true})));
    put('E29', '', style({bold: true, border: true, right: true}));
    put('F29', '', style({bold: true, border: true, right: true}));

    put('A31', '', style({italic: true, wrap: true}), [30, 0, 1, 8]);
    ws.getCells().setRowHeight(30, 32);
    put('A33', 'NGƯỜI GỬI HÀNG', style({bold: true, center: true}), [32, 0, 1, 3]);
    put('D33', 'ĐƠN VỊ VẬN TẢI', style({bold: true, center: true}), [32, 3, 1, 2]);
    put('F33', 'NGƯỜI NHẬN HÀNG', style({bold: true, center: true}), [32, 5, 1, 3]);
    put('A34', '(Thủ kho BTCOM — ký, đóng dấu, ghi rõ họ tên)', style({italic: true, center: true, wrap: true, size: 10}), [33, 0, 1, 3]);
    put('D34', '(Tài xế đối tác — ký khi nhận tại bến)', style({italic: true, center: true, wrap: true, size: 10}), [33, 3, 1, 2]);
    put('F34', '(Kho trung chuyển — ký khi nhập kho)', style({italic: true, center: true, wrap: true, size: 10}), [33, 5, 1, 3]);
    ws.getCells().setRowHeight(33, 28);
    put('A39', 'Tờ khai lập thành 02 liên: liên 1 BTCOM giữ tại kho tổng; liên 2 đi theo hàng, kho trung chuyển lưu. '
        + 'Số tờ khai do hệ thống XECA Kho vận cấp; thủ kho in tại kho tổng ở bước 7.', style({italic: true, wrap: true, size: 10}), [38, 0, 1, 8]);
    ws.getCells().setRowHeight(38, 30);

    const ps = ws.getPageSetup();
    ps.setPaperSize(PaperSizeType.PaperA4);
    ps.setOrientation(PageOrientationType.Portrait);
    ps.setFitToPagesWide(1);
    ps.setFitToPagesTall(0);
    ps.setFooter(1, FOOTER);
    ps.setFirstPageNumber(1);
    wb.save(out);
    return out;
}

module.exports = {FILE, NAME, DEFINITION, READ_OPTIONS, ITEMS_ROW, FOOTER, build};

if (require.main === module){
    console.log('Đã tạo', build(require('aspose.cells.node')));
}
