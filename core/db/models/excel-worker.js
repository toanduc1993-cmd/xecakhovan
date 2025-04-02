const Cell = require('aspose.cells');
const moment = require('moment');
const path = require('path');

/**
 * Chưa hỗ trợ trường hợp dùng []
 */
function parseValue(object, exp) {
    let val;
    if (exp.indexOf('.') > 0) {
        let parts = exp.split('.');
        val = object;
        while (parts.length > 0) {
            let p = parts.shift();
            val = val[p];
            if (val === undefined || val === null) {
                return '';
            }
        }
    } else {
        val = object[exp]
    }
    let _date = moment(val, 'YYYY-MM-DDTHH:mm:ss.SSSZ', true);
    if (_date.isValid()) {
        return _date.toDate();
    } else {
        return val;
    }
}

const qr = require('qr-image');
async function addQR(ws, cell, text, opts={}) {
    var pictures = ws.getPictures();
    let qrstream;
    if (!opts.vietqr){
        qrstream = qr.image(text, Object.assign({
            ec_level: 'M',
            margin: 1
        }, opts));
    } else {
        const jimp = require('jimp');
        const {Readable} = require('stream');
        qrstream = new Readable();
        qrstream._read = function(){};

        let base = qr.imageSync(text, Object.assign({ ec_level: 'M', margin: 1 }, opts));
        let QR = await jimp.read(base);
        let Logo = await jimp.read(path.resolve(__dirname, '../../lib/vietqr.png'));
        let size = QR.bitmap.width;
        let lz = Math.floor(size * 0.18);
        Logo.resize(lz, lz);
        let offset = Math.floor((size - lz) / 2);
        QR.composite(Logo, offset, offset);
        QR.getBuffer(jimp.MIME_PNG, (err, buf) => {
            if (err){
                return qrstream.push(null);
            }
            qrstream.push(buf);
            qrstream.push(null);
        })
    }

    return new Promise((resolve, reject) => {
        Cell.PictureCollection.addPictureFromStream(pictures, cell.getRow(), cell.getColumn(), qrstream,
            function (index, err) {
                if (err){
                    return resolve(false);
                }else{
                    resolve(true);
                }
            }
        );
    });
}
async function print(model, data, prepare) {
    let definitions = model.definition;
    definitions.sort((a, b) => {
        if (a.cols && !b.cols) return 1;
        if (b.cols && !a.cols) return -1;
        return 0;
    })
    let wb = model.workbook ? model.workbook : new Cell.Workbook(model.template);
    let ws = wb.getWorksheets().get(model.sheet);
    let cells = ws.getCells();

    if (prepare && typeof prepare === 'function') {
        prepare(wb);
    }

    if (this.user) {
        data['$user'] = { username: this.user.username, name: this.user.name, email: this.user.email };
    }

    let offset = 0;
    for (let def of definitions) {
        let cell;
        if (def.cell) {
            cell = cells.get(def.cell);
        } else {
            cell = cells.get(def.row, def.column);
        }
        let row = cell.getRow();
        let col = cell.getColumn();
        if (offset > 0) {
            cell = cells.get(row + offset - 1, col);
        }
        if (def.value == "$date") {
            cell.putValue(moment().format(def.format))
        } else if (def.value == '$f') {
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
                for (let item of value) {
                    if (def.cols && def.cols.length > 0){
                        for (let col of def.cols) {
                            if (col.length < 2) continue;
                            item['$index'] = index + 1;
                            let col_val = parseValue(item, col[1]);
                            if (col_val instanceof Date) {
                                col_val = moment(col_val).format('DD/MM/YYYY');
                            }
                            if (col_val !== undefined && col_val != null) {
                                let convert = !isNaN(col_val);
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
                            let c = model.item_columns[i];
                            let col_val = parseValue(item, c.col);
                            if (col_val instanceof Date) {
                                col_val = moment(col_val).format('DD/MM/YYYY');
                            }
                            if (col_val !== undefined && col_val != null) {
                                let convert = !isNaN(col_val);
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
                        let opts = {};
                        if (def.format.startsWith('vietqr')){
                            opts.vietqr = true;
                        }
                        let ec_level = def.format[7];
                        let margin = def.format[8];
                        let size = def.format[10]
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
                    }else if (value != null && value != undefined){
                        cell.putValue(value.toString(), true);
                    }
                }
            }
        }
    }
    wb.calculateFormula();
    //try to autofit.
    if (model.read_options._auto_fit !== false) {
        let options = new Cell.AutoFitterOptions();
        options.setAutoFitMergedCells(true);
        options.setOnlyAuto(true);
        ws.autoFitRows(options);
    }
    return wb;
}
//data is sent through serialization so we lost date type.
function print_table(model, data) {
    let wb = new Cell.Workbook();
    let ws = wb.getWorksheets().get(0);
    let cells = ws.getCells();

    for (let j = 0; j < model.columns.length; j++) {
        let col = model.columns[j];
        if (col == null || col == undefined) {
            continue;
        }
        let cell = cells.get(0, j);
        if (typeof col === 'object') {
            cell.putValue(col.label || '');
        } else {
            cell.putValue(col);
        }
    }

    for (let i = 0; i < data.length; i++) {
        let row = data[i];
        for (let j = 0; j < model.columns.length; j++) {
            let col = model.columns[j];
            let col_name = typeof col === 'object' ? col.col : col;
            let val = parseValue(row, col_name);
            if (val == null || val == undefined || (typeof val === 'object' && !(val instanceof Date))) {
                continue;
            }
            let cell = cells.get(i + 1, j);
            if (val instanceof Date) {
                val = moment(val).format('YYYY-MM-DD HH:mm:ss');
            }
            cell.putValue(val);
        }
    }
    return wb;
}
//neu 5 phut ma khong co message nao thi tu thoat.
let timeout = setTimeout(() => {
    process.exit(3);
}, 300 * 1000)
process.on('message', async (msg) => {
    clearTimeout(timeout);
    try {
        let {
            opts,
            data,
            template,
            filepath,
            model,
        } = msg;
        opts = opts || { format: "excel" };
        let format;
        switch (opts.format) {
            case "pdf":
            case "print":
                format = Cell.SaveFormat.PDF;
                break;
            default:
                format = Cell.SaveFormat.XLSX;
                break;
        }

        let wb;
        if (msg.print_template) {
            wb = await print(template, data);
        } else if (msg.print_table) {
            wb = print_table(model, data);
        } else {
            process.exit(2);
        }
        wb.save(filepath, format);
        process.exit(0);
    } catch (error) {
        console.log(error);
        process.exit(1);
    }
})