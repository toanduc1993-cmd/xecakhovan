/**
 * Mẫu in mặc định "Tờ khai gửi hàng hóa" (SPEC §6.4). Chỉ là MẪU KHỞI ĐẦU: install() tạo bản ghi res_printable
 * trỏ tới file .xlsx sinh từ đây nếu chưa có; sau đó người dùng sửa/thay ở Cài đặt hệ thống → Mẫu In.
 *
 * Sinh lại file:  node modules/xeca-khovan/print-templates/to-khai.js
 * Dữ liệu in: kv_request.meta.tokhai (lib/tokhai.js) — xem kv.request._read_for_print.
 */
const path = require('path');

const FILE = path.join(__dirname, 'to-khai-gui-hang.xlsx');
const NAME = 'Tờ khai gửi hàng hóa (mẫu mặc định)';
const ITEMS_ROW = 29; // dòng dữ liệu hàng — bị chèn thêm dòng khi nhiều mặt hàng

/** Ánh xạ ô -> dữ liệu (cú pháp res_printable.definition). */
const DEFINITION = [
    {cell: 'A1', value: 'carrier.name'},
    {cell: 'A6', value: 'no', format: 'Số: {}'},
    {cell: 'D6', value: 'issued_text', format: 'Lập lúc: {}'},
    {cell: 'G4', value: 'qrcode', format: 'qrcode:M1:3'},
    {cell: 'C9', value: 'sender.name'}, {cell: 'C10', value: 'sender.address'},
    // format '{}' = ghi nguyên chuỗi: bộ in đổi chuỗi toàn chữ số thành số (mất số 0 đầu của MST/CCCD/SĐT).
    {cell: 'C11', value: 'sender.id_no', format: '{}'}, {cell: 'C12', value: 'sender.phone', format: '{}'},
    {cell: 'C15', value: 'receiver.name'}, {cell: 'C16', value: 'receiver.address'},
    {cell: 'C17', value: 'receiver.id_no', format: '{}'}, {cell: 'C18', value: 'receiver.phone', format: '{}'},
    {cell: 'C21', value: 'carrier.name'}, {cell: 'C22', value: 'carrier.address'},
    {cell: 'C23', value: 'carrier.phone', format: '{}'}, {cell: 'C24', value: 'vehicle_plate', format: '{}'},
    {cell: 'C25', value: 'route'},
    {cell: 'E30', value: 'total_qty'}, {cell: 'F30', value: 'total_weight'},
    {cell: 'A38', value: 'handed_by'}, {cell: 'E38', value: 'received_by'},
    {cell: 'E39', value: 'issued_text', format: 'Đã xác nhận điện tử lúc {}'},
    {cell: `A${ITEMS_ROW}`, value: 'lines', cols: [['A', '$index'], ['B', 'code'], ['C', 'name'], ['D', 'unit'],
        ['E', 'qty'], ['F', 'weight_kg'], ['G', 'lot']]},
];

/** Dựng file mẫu .xlsx bằng Aspose (Cell = require('aspose.cells.node')). */
function build(Cell, out = FILE){
    const {TextAlignmentType, BorderType, CellBorderType, Color, PaperSizeType, PageOrientationType} = Cell;
    const wb = new Cell.Workbook();
    const ws = wb.getWorksheets().get(0);
    ws.setName('To khai');
    const cells = ws.getCells();
    const style = ({bold, size, italic, center, wrap, border} = {}) => {
        const s = wb.createStyle();
        s.getFont().setName('Times New Roman');
        s.getFont().setSize(size || 11);
        if (bold) s.getFont().setIsBold(true);
        if (italic) s.getFont().setIsItalic(true);
        if (center) s.setHorizontalAlignment(TextAlignmentType.Center);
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
    [6, 14, 34, 9, 11, 13, 14].forEach((w, i) => cells.setColumnWidth(i, w));

    put('A1', 'ĐƠN VỊ VẬN TẢI', style({bold: true, center: true, wrap: true}), [0, 0, 1, 3]);
    put('D1', 'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM', style({bold: true, center: true}), [0, 3, 1, 4]);
    put('A2', '(Đơn vị vận tải)', style({italic: true, center: true, size: 10}), [1, 0, 1, 3]);
    put('D2', 'Độc lập - Tự do - Hạnh phúc', style({bold: true, center: true}), [1, 3, 1, 4]);
    put('A4', 'TỜ KHAI GỬI HÀNG HÓA', style({bold: true, center: true, size: 16}), [3, 0, 1, 6]);
    put('A5', '(Hàng hóa ký gửi theo xe ô tô khách – Điều 68 Luật Đường bộ 2024)', style({italic: true, center: true}), [4, 0, 1, 6]);
    put('A6', 'Số:', style({center: true}), [5, 0, 1, 3]);
    put('D6', 'Lập lúc:', style({center: true}), [5, 3, 1, 3]);

    const section = (row, title) => put(`A${row}`, title, style({bold: true}), [row - 1, 0, 1, 7]);
    const field = (row, label) => {
        put(`A${row}`, label, style(), [row - 1, 0, 1, 2]);
        put(`C${row}`, '', style({wrap: true}), [row - 1, 2, 1, 5]);
    };
    section(8, 'I. NGƯỜI GỬI HÀNG');
    field(9, 'Tên tổ chức / cá nhân:'); field(10, 'Địa chỉ:'); field(11, 'Số định danh / MST:'); field(12, 'Điện thoại:');
    section(14, 'II. NGƯỜI NHẬN HÀNG');
    field(15, 'Tên tổ chức / cá nhân:'); field(16, 'Địa chỉ:'); field(17, 'Số định danh / MST:'); field(18, 'Điện thoại:');
    section(20, 'III. ĐƠN VỊ VẬN TẢI (kiểm tra hàng theo tờ khai và xác nhận)');
    field(21, 'Tên đơn vị:'); field(22, 'Địa chỉ:'); field(23, 'Điện thoại:'); field(24, 'Biển số xe:'); field(25, 'Tuyến:');
    section(27, 'IV. HÀNG HÓA KÝ GỬI');
    ['STT', 'Mã hàng', 'Tên hàng', 'ĐVT', 'Số lượng', 'Khối lượng (kg)', 'Lô'].forEach((h, i) =>
        put(`${'ABCDEFG'[i]}28`, h, style({bold: true, center: true, wrap: true, border: true})));
    ['A', 'B', 'C', 'D', 'E', 'F', 'G'].forEach(c =>
        put(`${c}${ITEMS_ROW}`, '', style({border: true, wrap: true, center: c === 'A' || c === 'D'})));
    put('A30', 'Tổng cộng', style({bold: true, center: true, border: true}), [29, 0, 1, 4]);
    ['B30', 'C30', 'D30', 'G30'].forEach(r => put(r, undefined, style({border: true})));
    put('E30', '', style({bold: true, border: true}));
    put('F30', '', style({bold: true, border: true}));

    put('A32', 'Người gửi cam kết hàng hóa không thuộc danh mục hàng cấm, hàng dễ cháy, nổ, động vật sống, thực phẩm tươi sống '
        + 'không bảo đảm an toàn; thông tin kê khai trên tờ khai là đúng sự thật.', style({italic: true, wrap: true}), [31, 0, 1, 7]);
    ws.getCells().setRowHeight(31, 32);
    put('A34', 'NGƯỜI GIAO HÀNG', style({bold: true, center: true}), [33, 0, 1, 3]);
    put('E34', 'ĐẠI DIỆN ĐƠN VỊ VẬN TẢI', style({bold: true, center: true}), [33, 4, 1, 3]);
    put('A35', '(Ký, ghi rõ họ tên)', style({italic: true, center: true, size: 10}), [34, 0, 1, 3]);
    put('E35', '(Kiểm tra, xác nhận — ký, ghi rõ họ tên)', style({italic: true, center: true, size: 10}), [34, 4, 1, 3]);
    put('A38', '', style({bold: true, center: true}), [37, 0, 1, 3]);
    put('E38', '', style({bold: true, center: true}), [37, 4, 1, 3]);
    put('E39', '', style({italic: true, center: true, size: 10}), [38, 4, 1, 3]);
    put('A41', 'Tờ khai lập thành 02 bản, mỗi bên giữ 01 bản. Bản điện tử sinh tự động trên hệ thống XECA Kho vận khi bàn giao '
        + 'tại bến (bước 9); in giấy khi cơ quan chức năng hoặc các bên yêu cầu.', style({italic: true, wrap: true, size: 10}), [40, 0, 1, 7]);
    ws.getCells().setRowHeight(40, 30);

    const ps = ws.getPageSetup();
    ps.setPaperSize(PaperSizeType.PaperA4);
    ps.setOrientation(PageOrientationType.Portrait);
    ps.setFitToPagesWide(1);
    ps.setFitToPagesTall(0);
    wb.save(out);
    return out;
}

module.exports = {FILE, NAME, DEFINITION, ITEMS_ROW, build};

if (require.main === module){
    console.log('Đã tạo', build(require('aspose.cells.node')));
}
