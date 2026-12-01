const Cell = require('aspose.cells.node');
const moment = require('moment');
const path = require('path');

/**
 * Chưa hỗ trợ trường hợp dùng []
 */
function parseValue(object, exp) {
    let val;
    if (exp.indexOf('.') > 0) {
        const parts = exp.split('.');
        val = object;
        while (parts.length > 0) {
            const p = parts.shift();
            val = val[p];
            if (val === undefined || val === null) {
                return '';
            }
        }
    } else {
        val = object[exp]
    }
    const _date = moment(val, 'YYYY-MM-DDTHH:mm:ss.SSSZ', true);
    if (_date.isValid()) {
        return _date.toDate();
    } else {
        return val;
    }
}

const qr = require('qr-image');
async function addQR(ws, cell, text, opts={}) {
    const pictures = ws.getPictures();
    let qrstream;
    if (!opts.vietqr){
        qrstream = qr.imageSync(text, Object.assign({
            ec_level: 'M',
            margin: 1
        }, opts));
    } else {
        const jimp = require('jimp');
        const base = qr.imageSync(text, Object.assign({ ec_level: 'M', margin: 1 }, opts));
        const QR = await jimp.read(base);
        const Logo = await jimp.read(path.resolve(__dirname, '../../lib/vietqr.png'));
        const size = QR.bitmap.width;
        const lz = Math.floor(size * 0.18);
        Logo.resize(lz, lz);
        const offset = Math.floor((size - lz) / 2);
        QR.composite(Logo, offset, offset);
        QR.getBuffer(jimp.MIME_PNG, (err, buf) => {
            qrstream = buf;
        })
    }
    return pictures.add(cell.getRow(), cell.getColumn(), qrstream);
}
async function print(model, data, prepare) {
    const definitions = model.definition;
    //sắp xếp để in các mục không phải là mảng trước.
    //tuy nhiên, trong 1 số trường hợp thì lại phải in theo đúng thứ tự.
    if (model.read_options && model.read_options.no_sort){
        //skip sorting if no_sort is true. This is useful when we want to print in the order of definition, for example when there are some dynamic columns and we want to make sure they are printed in the correct order.
    }else{
        definitions.sort((a, b) => {
            if (a.cols && !b.cols) return 1;
            if (b.cols && !a.cols) return -1;
            return 0;
        })
    }
    const wb = model.workbook ? model.workbook : new Cell.Workbook(model.template);
    const ws = wb.getWorksheets().get(model.sheet);
    const cells = ws.getCells();

    if (prepare && typeof prepare === 'function') {
        prepare(wb);
    }

    if (this.user) {
        data['$user'] = { username: this.user.username, name: this.user.name, email: this.user.email };
    }

    let offset = 0;
    for (const def of definitions) {
        let cell;
        if (def.cell) {
            cell = cells.get(def.cell);
        } else {
            cell = cells.get(def.row, def.column);
        }
        const row = cell.getRow();
        const col = cell.getColumn();
        if (offset > 0) {
            cell = cells.get(row + offset - 1, col);
        }
        if (def.value === "$date") {
            cell.putValue(moment().format(def.format))
        } else if (def.value === '$f') {
            cell.putValue(def.format);
        } else {
            let value = parseValue(data, def.value);
            if (value instanceof Date) {
                cell.putValue(moment(value).format(def.format || 'DD/MM/YYYY'))
            } else if (Array.isArray(value)) {
                let index = 0;
                if (value.length > 1) {
                    cells.insertRows(row + offset + 1, value.length - 1);
                }
                //need to copy before first data is fill in.
                for (let i = 1; i < value.length; i++) {
                    cells.copyRows(cells, row + offset, row + offset + i, 1);
                }
                for (const item of value) {
                    if (def.cols && def.cols.length > 0){
                        for (const col of def.cols) {
                            if (col.length < 2) continue;
                            item['$index'] = index + 1;
                            let col_val = parseValue(item, col[1]);
                            if (col_val instanceof Date) {
                                col_val = moment(col_val).format('DD/MM/YYYY');
                            }
                            if (col_val !== undefined && col_val != null) {
                                const convert = !isNaN(col_val);
                                if (convert){
                                    col_val = col_val.toString();
                                }
                                if (typeof col[0] === 'number') {
                                    cells.get(row + offset + index, col[0]).putValue(col_val, convert);
                                } else {
                                    cells.get(`${col[0]}${row + offset + index + 1}`).putValue(col_val, convert);
                                }
                            }
                        }
                    }else if (model.item_columns){
                        //Hiện thị toàn bộ các trường theo thứ tự như trong báo cáo webview.
                        //Áp dụng cho báo cáo pivot vì cố lượng các cột không biết trước.
                        for (let i=0; i<model.item_columns.length; i++){
                            const c = model.item_columns[i];
                            let col_val = parseValue(item, c.col);
                            if (col_val instanceof Date) {
                                col_val = moment(col_val).format('DD/MM/YYYY');
                            }
                            if (col_val !== undefined && col_val != null) {
                                const convert = !isNaN(col_val);
                                if (convert){
                                    col_val = col_val.toString();
                                }
                                cells.get(row + offset + index, col + i).putValue(col_val, convert);
                            }
                        }
                    }
                    index++;
                }
                if (value.length > 1) {
                    offset += (value.length - 1);
                }
            } else {
                if (value == null) {
                    value = '';
                }
                if (def.format) {
                    if (def.format.startsWith('qrcode') || def.format.startsWith('vietqr')) {
                        const opts = {};
                        if (def.format.startsWith('vietqr')){
                            opts.vietqr = true;
                        }
                        const ec_level = def.format[7];
                        const margin = def.format[8];
                        const size = def.format[10];
                        if (['L', 'M', 'Q', 'H'].includes(ec_level)){
                            opts.ec_level = ec_level;
                        }
                        if (!isNaN(margin) && margin >= 1 && margin <= 4){
                            opts.margin = parseInt(margin);
                        }
                        if (size && !isNaN(size) && size >= 1 && size <= 9){
                            opts.size = parseInt(size);
                        }
                        await addQR(ws, cell, value, opts);
                    } else {
                        cell.putValue(def.format.replace(/\{\}/g, value));
                    }
                } else {
                    if (isNaN(value)){
                        cell.putValue(value);
                    }else if (value != null && value !== undefined){
                        cell.putValue(value.toString(), true);
                    }
                }
            }
        }
    }
    wb.calculateFormula();
    //try to autofit.
    if (model.read_options._auto_fit !== false) {
        const options = new Cell.AutoFitterOptions();
        options.setAutoFitMergedCellsType(Cell.AutoFitMergedCellsType.EachLine);
        options.setOnlyAuto(true);
        ws.autoFitRows(options);
    }
    if (model.read_options && model.read_options.keep_footer) keepFooter(ws, model.read_options.keep_footer, offset);
    return wb;
}
/**
 * Tuỳ chọn mẫu in (read_options.keep_footer, mặc định tắt — XECA Kho vận YCBS-03 gói A, phiếu xuất kho): không để trang chỉ có khối
 * chữ ký. Khi khối "min_lines dòng hàng cuối + dòng tổng + khối cuối phiếu" bị ngắt trang tự động cắt ngang thì ngắt trang tay ngay
 * trước khối đó. kf = {lines: ô dòng hàng đầu tiên của mẫu (vd 'A13'), last_row: hàng cuối của khối cuối phiếu trên mẫu (1..),
 * min_lines: mặc định 3}. offset: số hàng đã chèn khi điền mảng dòng hàng.
 */
function keepFooter(ws, kf, offset) {
    const first = ws.getCells().get(kf.lines).getRow();
    const start = first + offset + 1 - (kf.min_lines || 3);
    const last = kf.last_row - 1 + offset;
    if (start <= first) return;
    const pages = ws.getPrintingPageBreaks(new Cell.ImageOrPrintOptions());
    if (pages.some(a => a.startRow > start && a.startRow <= last)) ws.getHorizontalPageBreaks().add(`A${start + 1}`);
}
//data is sent through serialization so we lost date type.
function print_table(model, data) {
    const wb = new Cell.Workbook();
    const ws = wb.getWorksheets().get(0);
    const cells = ws.getCells();

    for (let j = 0; j < model.columns.length; j++) {
        const col = model.columns[j];
        if (col == null || col === undefined) {
            continue;
        }
        const cell = cells.get(0, j);
        if (typeof col === 'object') {
            cell.putValue(col.label || '');
        } else {
            cell.putValue(col);
        }
    }

    for (let i = 0; i < data.length; i++) {
        const row = data[i];
        for (let j = 0; j < model.columns.length; j++) {
            const col = model.columns[j];
            const col_name = typeof col === 'object' ? col.col : col;
            let val = parseValue(row, col_name);
            if (val == null || val === undefined || (typeof val === 'object' && !(val instanceof Date))) {
                continue;
            }
            const cell = cells.get(i + 1, j);
            if (val instanceof Date) {
                val = moment(val).format('YYYY-MM-DD HH:mm:ss');
            }
            cell.putValue(val);
        }
    }
    return wb;
}
//neu 5 phut ma khong co message nao thi tu thoat.
const timeout = setTimeout(() => {
    process.exit(3);
}, 300 * 1000)
process.on('message', async (msg) => {
    clearTimeout(timeout);
    try {
        const {
            opts = {format: "excel"},
            data,
            template,
            filepath,
            model,
        } = msg;
        let format;
        switch (opts.format) {
            case "pdf":
            case "print":
                format = Cell.SaveFormat.Pdf;
                break;
            default:
                format = Cell.SaveFormat.Xlsx;
                break;
        }

        let wb;
        if (msg.print_template) {
            wb = await print(template, data);
            // Nhiều liên trong một tệp (XECA Kho vận: tờ khai 02 liên, phiếu xuất kho 03 liên — SPEC-ycbs01 §8):
            // msg.copies = [{cell: 'G1', text: 'Liên 1/2 – …'}, …]. Sheet đã điền được nhân bản, mỗi bản ghi nhãn liên riêng.
            if (Array.isArray(msg.copies) && msg.copies.length) {
                const sheets = wb.getWorksheets();
                const base = template.sheet || 0;
                const indexes = [base];
                for (let i = 1; i < msg.copies.length; i++) indexes.push(sheets.addCopy(base));
                msg.copies.forEach((c, i) => {
                    const ws = sheets.get(indexes[i]);
                    if (c.name) ws.setName(String(c.name).slice(0, 31));
                    if (c.cell) ws.getCells().get(c.cell).putValue(c.text || '');
                });
            }
            // Tuỳ chọn read_options.copy_page_total (mặc định tắt — XECA Kho vận YCBS-03 gói A): &N trong chân trang là tổng số trang
            // của từng sheet (từng liên) thay vì của cả tệp.
            if (template.read_options && template.read_options.copy_page_total) {
                const sheets = wb.getWorksheets();
                for (let i = 0; i < sheets.getCount(); i++) {
                    const ps = sheets.get(i).getPageSetup();
                    const n = String(sheets.get(i).getPrintingPageBreaks(new Cell.ImageOrPrintOptions()).length);
                    for (let s = 0; s < 3; s++) if ((ps.getFooter(s) || '').includes('&N')) ps.setFooter(s, ps.getFooter(s).replace(/&N/g, n));
                }
            }
        } else if (msg.print_table) {
            wb = print_table(model, data);
        } else {
            process.exit(2);
        }
        wb.save(filepath, format);
        process.exit(0);
    } catch (error) {
        console.error(error.message);
        process.send({message: error.message, stack: error.stack});
        process.exit(1);
    }
})