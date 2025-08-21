const {Model, DATATYPES} = require('./base');
const Cell = require('aspose.cells.node');
const moment = require('moment');
const cp = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

/**
 * Chưa hỗ trợ trường hợp dùng []
 */
function parseValue(object, exp){
    if (exp.indexOf('.') > 0){
        let parts = exp.split('.');
        let val = object;
        while(parts.length > 0){
            let p = parts.shift();
            if (typeof val == 'object' && val !== null){
                val = val[p];
            }else{
                return '';
            }
            if (val === undefined || val === null){
                return '';
            }
        }
        return val;
    }
    return object[exp];
}

class Printable extends Model {
    constructor(db){
        super("res_printable", {
            id: {pk: true, datatype: "serial"},
            name: {datatype: "VARCHAR(250)", required: true},
            template: {datatype: "VARCHAR(250)", required: true},
            sheet: {datatype: DATATYPES.SMALLINT, required: true},
            definition: {datatype: "JSON", required: true},
            read_options: {datatype: "JSON"},
            module: {datatype: DATATYPES.SHORT_STRING, required: true},
            model: {datatype: DATATYPES.SHORT_STRING, required: true},
            category: {datatype: DATATYPES.SHORT_STRING, required: true}
        }, db)
    }

    permissions(){
        return {
            read: true,
            write: "sys_printable"
        }
    }

    /**
     * [
            {cell: 'A1', value: 'code'},
            {cell: 'A2', value: 'code'},
            {cell: 'A3', value: '$date', format: "DD/MM/YYYY"},
            {cell: 'A4', value: 'items', cols: [
                ['B', 'code'],
                ['D', 'code'],
                ['E', 'code'],
            ]},
            {cell: 'A5', value: 'code'}
        ]
     * @param {*} model 
     * @param {*} data 
     */
    print(model, data, prepare){
        let definitions = model.definition;
        definitions.sort((a, b) => {
            if (a.cols && !b.cols) return 1;
            if (b.cols && !a.cols) return -1;
            return 0;
        })
        let wb = model.workbook ? model.workbook : new Cell.Workbook(model.template);
        //this is setting?
        wb.getSettings().setNumberDecimalSeparator(Cell.newChar(','));
        wb.getSettings().setNumberGroupSeparator(Cell.newChar('.'));
        let ws = wb.getWorksheets().get(model.sheet);
        let cells = ws.getCells();

        if (prepare && typeof prepare === 'function'){
            prepare(wb);
        }

        if (this.user){
            data['$user'] = {username: this.user.username, name: this.user.name, email: this.user.email};
        }

        let offset = 0;
        for(let def of definitions){
            let cell;
            if (def.cell){
                cell = cells.get(def.cell);
            }else{
                cell = cells.get(def.row, def.column);
            }
            let row = cell.getRow();
            let col = cell.getColumn();
            if (offset > 0){
                cell = cells.get(row + offset-1, col);
            }
            if (def.value == "$date"){
                cell.putValue(moment().format(def.format))
            } else if (def.value == '$f') {
                cell.putValue(def.format);
            }else {
                let value = parseValue(data, def.value);
                if (value instanceof Date){
                    cell.putValue(moment(value).format(def.format || 'DD/MM/YYYY'))
                }else if (Array.isArray(value)){
                    let index = 0;
                    if (value.length > 1){
                        cells.insertRows(row + offset + 1, value.length - 1);
                    }
                    //need to copy before first data is fill in.
                    for(let i=1; i<value.length; i++){
                        cells.copyRows(cells, row + offset, row + offset + i, 1);
                    }
                    for(let item of value){
                        for(let col of def.cols){
                            if (col.length < 2) continue;
                            item['$index'] = index + 1;
                            let col_val = parseValue(item, col[1]);
                            if (col_val instanceof Date){
                                col_val = moment(col_val).format('DD/MM/YYYY');
                            }
                            if (col_val !== undefined && col_val != null){
                                if (typeof col[0] === 'number'){
                                    cells.get(row+offset+index, col[0]).putValue(col_val);
                                }else{
                                    cells.get(`${col[0]}${row+offset+index+1}`).putValue(col_val);
                                }
                            }
                        }
                        index++;
                    }
                    if (value.length > 1){
                        offset += (value.length - 1);
                    }
                }else{
                    if (value == null){
                        value = '';
                    }
                    if (def.format){
                        cell.putValue(def.format.replace(/\{\}/g, value));
                    }else{
                        cell.putValue(value);
                    }
                }
            }
        }
        wb.calculateFormula();
        //try to autofit.
        if (model.read_options._auto_fit !== false){
            let options = new Cell.AutoFitterOptions();
            options.setAutoFitMergedCells(true);
            options.setOnlyAuto(true);
            ws.autoFitRows(options);
        }
        return wb;
    }

    print_table(model, data){
        let wb = new Cell.Workbook();
        let ws = wb.getWorksheets().get(0);
        let cells = ws.getCells();

        for(let j=0; j < model.columns.length; j++){
            let col = model.columns[j];
            if (col == null || col == undefined){
                continue;
            }
            let cell = cells.get(0, j);
            if (typeof col === 'object'){
                cell.putValue(col.label || '');
            }else{
                cell.putValue(col);
            }
        }

        for(let i=0; i<data.length; i++){
            let row = data[i];
            for(let j=0; j < model.columns.length; j++){
                let col = model.columns[j];
                let col_name = typeof col === 'object' ? col.col : col;
                let val = parseValue(row, col_name);
                if (val == null || val == undefined || (typeof val === 'object' && !(val instanceof Date))){
                    continue;
                }
                if (val instanceof Date){
                    val = moment(val).format('YYYY-MM-DD HH:mm');
                }else if (typeof val == 'object'){
                    continue;
                }
                let cell = cells.get(i+1, j);
                cell.putValue(val);
            }
        }
        return wb;
    }

    print_table_to_res(stream, model, data, opts){
        let printer = cp.fork(__dirname + '/excel-worker.js');
        opts = opts || { format: "excel" };
        let dir = fs.mkdtempSync(path.join(os.tmpdir(), 'printable-'));
        if (!opts.filename){
            opts.filename = moment().valueOf();
        }
        let filepath = path.join(dir, opts.filename);
        printer.send({
            print_table: true,
            data, 
            model,
            filepath,
            opts
        }, (err, file) => {
        })
        printer.on('message', message => {
            this.log.error(message, message.message);
        })
        printer.on('exit', (code, signal) => {
            if (code == 0){
                switch(opts.format){
                    case "pdf":
                        stream.setHeader('Content-Type', 'application/pdf');
                        stream.setHeader("Content-disposition", 'attachment;filename=' + opts.filename + '.pdf')
                        break;
                    case "print":
                        stream.setHeader('Content-Type', 'application/pdf');
                        stream.setHeader("Content-disposition", 'inline;filename=' + opts.filename + '.pdf')
                        break;
                    default:
                        stream.setHeader('Content-Type', 'application/vnd.ms-excel');
                        stream.setHeader("Content-disposition", 'attachment;filename=' + opts.filename + '.xlsx')
                        break;
                }
                stream.sendFile(filepath, {}, err => {
                    if (err){
                        stream.end();
                    }
                    //remove file
                    fs.unlinkSync(filepath);
                    fs.rmdir(dir, () => {});
                });
            }else{
                stream.end();
            }
        })
    }

    printToRes(stream, template, data, opts){
        let printer = cp.fork(__dirname + '/excel-worker.js');
        opts = opts || { format: "excel" };
        let dir = fs.mkdtempSync(path.join(os.tmpdir(), 'printable-'));
        if (!opts.filename){
            opts.filename = moment().valueOf();
        }
        let filepath = path.join(dir, opts.filename);
        printer.send({
            print_template: true,
            template, 
            data, 
            filepath,
            opts
        }, (err, file) => {
        })
        printer.on('message', message => {
            this.log.error(message, message.message);
        })
        printer.on('exit', (code, signal) => {
            if (code == 0){
                switch(opts.format){
                    case "pdf":
                        stream.setHeader('Content-Type', 'application/pdf');
                        stream.setHeader("Content-disposition", 'attachment;filename=' + opts.filename + '.pdf')
                        break;
                    case "print":
                        stream.setHeader('Content-Type', 'application/pdf');
                        stream.setHeader("Content-disposition", 'inline;filename=' + opts.filename + '.pdf')
                        break;
                    default:
                        stream.setHeader('Content-Type', 'application/vnd.ms-excel');
                        stream.setHeader("Content-disposition", 'attachment;filename=' + opts.filename + '.xlsx')
                        break;
                }
                stream.sendFile(filepath, {}, err => {
                    if (err){
                        stream.end();
                    }
                    //remove file
                    fs.unlinkSync(filepath);
                    fs.rmdir(dir, () => {});
                });
            }else{
                stream.end();
            }
        })
    }

    printWorkbook(stream, wb, opts){
        opts = opts || { format: "excel" };
        let format;
        switch(opts.format){
            case "pdf":
                format = Cell.SaveFormat.Pdf;
                stream.writeHead(200, {
                    'Content-Type': 'application/pdf',
                    'Content-disposition': 'attachment;filename=' + opts.filename + '.pdf'
                });
                break;
            default:
                format = Cell.SaveFormat.Xlsx;
                stream.writeHead(200, {
                    'Content-Type': 'application/vnd.ms-excel',
                    'Content-disposition': 'attachment;filename=' + opts.filename + '.xlsx',
                });
                break;
        }
        Cell.Workbook.saveToStream(wb, stream, format);
    }
}

module.exports = Printable;