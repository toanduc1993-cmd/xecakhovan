const core = require('template-core'), 
stringify = require('csv-stringify'),
moment = require('moment');
const fs = require('fs-extra');
const {AppError, UserError} = require('template-core/errors');
const {attachmentKey, printTemplateKey} = require('template-core/services/storage');

var ctrl = {};
ctrl.check_permision = async function (req, res, next) {
    try {
        let rs = {};
        rs[req.body.permission] = req.allowTo(req.body.permission);
        res.json(rs);
    } catch (e) {
        next(e)
    }
}
ctrl.search = async function (req, res, next) {
    try {
        let data = req.body;
        req._usage_object.action = `[${data.model}].search`;
        req._usage_object.info.body = data;
        //restrict access to model by user/roles
        let model = req.db.getModel(req.body.model, {user: req.user});
        let permission = model.permissions();
        if (permission.read !== true){
            req.required(permission.read, permission.write);
        }
        data.options = data.options || {};
        delete data.options._client;
        delete data.options._select;
        if (!data.fetchall) {
            if (data.page && data.page > 0){
                data.options.offset = (data.page - 1) * data.perpage;
            }else{
                data.page = 1;
                data.options.offset = 0;
            }
            if (data.perpage){
                data.options.limit = data.perpage;
            }else{
                data.perpage = 20;
                data.options.limit = 20;
            }
        }

        //chan join voi bang khong co quyen.
        if (data.options.joins){
            for(let join of data.options.joins){
                const m = req.db.getModel(join.to);
                const p = m.permissions();
                if (p.read !== true && !req.allowTo(p.read)){
                    join.to = false;
                }
            }
            data.options.joins = data.options.joins.filter(j => j.to);
        }

        let count = 0;
        let items = await model.search(data.domains, data.options);
        if (data.options.post_join_process && data.options.joins){
            for(let join of data.options.joins){
                const Model = req.db.getModel(join.to);
                if (typeof Model._post_join_process == 'function'){
                    await Model._post_join_process(items, join.as);
                }
            }
        }

        /**
         * fix bug phân trang
         * 
         */
        if (data.fetchall || data.options.client_paging == true){
            count = items.length;
        }else if (data.options.limit > items.length){
            count = items.length + data.options.offset;
        }else{
            count = await model.count(data.domains, data.options);
        }
        let columns;
        if (data.options.get_columns){
            columns = model.get_fields();
        }
        res.json({
            data: items,
            meta: {
                page: data.page,
                pages: parseInt(Math.ceil(count/data.perpage)),
                perpage: data.perpage,
                total: parseInt(count),
                columns,
            }
        });
    } catch (e) {
        req.core.logger.error(req.body, e.message)
        next(e)
    }
}

ctrl.write = async function(req, res, next){
    try {
        let data = req.body;
        let model = req.db.getModel(req.body.model, {user: req.user});
        req._usage_object.action = `[${data.model}]`;
        //TODO: do we need seperate create and update?
        let permission = model.permissions();
        if (permission.write !== true){
            req.required(permission.write);
        }
        let result = await model.write(data.args);
        res.json({ok: true, message: "Thành công!", result});
    } catch (error) {
        if (error instanceof UserError){
            return res.status(400).json({ok: false, message: error.message});    
        }
        req.core.logger.error({stack: error.stack}, error.message);
        res.status(500).json({ok: false, message: error.message});
    }
}

ctrl.execute = async function(req, res, next){
    try {
        
        let data = req.body;
        if (data.method == "init" || data.method == "sync" || data.method.indexOf("_") == 0){
            throw new Error("method not supported");
        }
        req._usage_object.action = `[${data.model}].${data.method}`;
        req._usage_object.info.body = data;
        let model = req.db.getModel(req.body.model, {user: req.user});
        let permission = model.permissions();
        permission.search = permission.read;
        if (permission.remove === undefined && permission.delete !== undefined){
            permission.remove = permission.delete;
        }
        if (permission[data.method] === undefined){
            permission = model._base_permissions();
        }
        
        if (permission[data.method] !== true){
            req.required(permission[data.method]);
        }
        if (data.options){
            let keys = Object.keys(data.options);
            for(let key of keys){
                if (key.indexOf("_") == 0){
                    delete data.options[key];
                }
            }
        }else{
            data.options = {};
        }
        if (typeof model[data.method] != "function"){
            throw new Error(`Phương thức ${data.model}.${data.method} không tồn tại`);
        }
        let result = null;

        function check_join(method, options={}){
            if (method != 'search' && method != 'read'){
                return options;
            }
            if (options.joins){
                for(let join of options.joins){
                    const m = req.db.getModel(join.to);
                    const p = m.permissions();
                    if (p.read !== true && !req.allowTo(p.read)){
                        join.to = false;
                    }
                }
                options.joins = options.joins.filter(j => j.to);
            }
            return options;
        }

        if (data.args && Array.isArray(data.args)){
            for(let arg of data.args){
                for(let p in arg){
                    if (p.indexOf("_") == 0){
                        delete arg[p];
                    }
                }
            }
            data.args[1] = check_join(data.method, data.args[1]);
            result = await model[data.method](...data.args);
        }else{
            data.options = check_join(data.method, data.options);
            result = await model[data.method](data.domains, data.options);
        }
        res.json({ok: true, message: "Thành công!", result});
    } catch (error) {
        if (! error instanceof AppError){
            req.core.logger.error(req.body, error.message);
        }
        res.json({ok: false, message: error.message});
    }
}

ctrl.delete = async function(req, res, next){
    try {
        let data = req.body;
        let model = req.db.getModel(req.body.model, {user: req.user});
        req._usage_object.action = `[${data.model}]`;
        let permission = model.permissions();
        if (permission.remove !== undefined && permission.delete === undefined){
            permission.delete = permission.remove;
        }
        if (permission.delete === undefined){
            if (permission.write !== true){
                req.required(permission.write);
            }
        }else{
            if (permission.delete !== true){
                req.required(permission.delete);
            }
        }
        let result = await model.remove([['id', 'IN', data.ids]], {});
        if (result.rowCount > 0){
            res.json({ok: true, message: `${result.rowCount} record deleted.`})
        }else{
            res.status(500).json({ok: false, message: `Record cannot be deleted.`});
        }
    } catch (error) {
        req.core.logger.error({err: error.message}, 'request error');
        res.status(500).json({ok: false, message: error.message});
    }
}

ctrl.read = async function(req, res, next){
    try {
        let options = req.body.options || {};
        let keys = Object.keys(options);
        for(let key of keys){
            if (key.indexOf("_") == 0){
                delete options[key];
            }
        }
        req._usage_object.action = `[${req.body.model}]`;
        let model = req.db.getModel(req.body.model, {user: req.user});
        let permission = model.permissions();
        if (permission.read !== true){
            req.required(permission.read, permission.write);
        }
        if (options.joins){
            for(let join of options.joins){
                const m = req.db.getModel(join.to);
                const p = m.permissions();
                if (p.read !== true && !req.allowTo(p.read)){
                    join.to = false;
                }
            }
            options.joins = options.joins.filter(j => j.to);
        }
        let record = await model.read([['id', '=', req.body.id]], options);
        res.json({
            data: record[0]
        });
    } catch (error) {
        req.core.logger.error({err: error.message}, 'request error');
        res.status(500).json({message: error.message});
    }
}

const path = require('path');

/**
 * XECA (ADR XK-0007): đường dẫn local của mẫu in để Aspose mở. Mẫu tải lên nằm trong app.storage
 * (object storage thì tải về cache theo etag); mẫu đi kèm code đọc thẳng từ đĩa như cũ.
 */
/** Key của file Excel chờ nhập. Chỉ nhận tên do multer sinh (32 hex). */
function importKey(filename){
    if (!/^[0-9a-f]{32}$/.test(String(filename || ''))){
        throw new Error('File nhập không hợp lệ, hãy tải lại file');
    }
    return `tmp/imports/${filename}`;
}

async function templateFile(req, template){
    const key = printTemplateKey(template);
    if (key) return req.db.app.storage.toLocalFile(key);
    return path.resolve(path.join("./", template));
}
ctrl.print = async function(req, res, next){
    try {
        let model = req.db.getModel(req.query.model || req.body.model, {user: req.user});
        req._usage_object.action = `[${model.name}]`;
        let permission = model.permissions();
        if (permission.read !== true){
            req.required(permission.read, permission.write);
        }
        let print = req.db.getModel("res.printable", {user: req.user});
        let printTemplate;
        if (req.query.template){
            printTemplate = await print.findById(req.query.template);
        }else if (req.query.pcat){
            let templates = await print.search([['category', '=', req.query.pcat]]);
            printTemplate = templates[0];
        }
        
        if (!printTemplate || !req.query.id) {
            throw new Error('Missing data');
        }
        
        let opts = printTemplate.read_options || {};
        let record = await model._read_for_print([['id', '=', req.query.id]], opts, req);
        record = record[0];

        if (!record){
            throw new Error('Record not found');
        }
        
        res.cookie('dlid', req.query.dlid || req.query.id);
        printTemplate.template = await templateFile(req, printTemplate.template);
        print.printToRes(res, printTemplate, record, {
            format: req.query.format,
            filename: `${encodeURIComponent(req.query.name || printTemplate.name)}-${encodeURIComponent(record.code || record.name || record.id)}`
        })
    } catch (error) {
        res.cookie('dlid', req.query.dlid || req.query.id);
        next(error);
    }
}

/**
 * Print with extra options and domains
 * @param {*} req 
 * @param {*} res 
 * @param {*} next 
 */
ctrl.print_post = async function(req, res, next){
    try {
        let payload = req.body;
        req._usage_object.action = `[${payload.model}]`;
        req._usage_object.info.body = payload;
        
        const Model = req.db.getModel(payload.model, {user: req.user});
        let method = payload.method || 'read';
        if (method == "init" || method == "sync" || method.indexOf("_") == 0){
            throw new Error("method not supported");
        }
        let permission = Model.permissions();
        permission.search = permission.read;
        if (permission[method] !== true){
            req.required(permission[method]);
        }
        let args = payload.args || [];
        //sanity
        for(let arg of args){
            for(let k of Object.keys(arg)){
                if (k.indexOf("_") == 0) {
                    delete arg[k];
                }
            }
        }

        const Print = req.db.getModel("res.printable", {user: req.user});
        let printTemplate;
        if (payload.template){
            printTemplate = await Print.findById(payload.template);
        }else if (payload.template_category){
            printTemplate = await Print.first([['category', '=', payload.template_category]]);
        }
        if (!printTemplate) {
            throw new Error('Missing data');
        }
        let filename = encodeURIComponent(`${printTemplate.name}-${moment().unix()}`);
        let ext = '';
        switch(payload.format){
            case "pdf": ext += '.pdf'; break;
            case "print": ext += '.pdf'; break;
            default:
                ext += ".xlsx";
                break;
        }
        res.setHeader('x-filename', filename + ext);
        let opts = printTemplate.read_options || {};
        args.push(opts);
        let record = await Model[method](...args);// ._read_for_print([['id', '=', req.query.id]], opts, req);
        printTemplate.template = await templateFile(req, printTemplate.template);
        Print.printToRes(res, printTemplate, record, {
            format: payload.format,
            filename,
        })
    } catch (error) {
        req.core.logger.error(error, "print error");
        next(error);
    }
}

ctrl.export_excel = async function(req, res, next){
    try {
        let payload = req.body;
        req._usage_object.action = `[${payload.model}]`;
        req._usage_object.info.body = payload;
        const Model = req.db.getModel(payload.model, {user: req.user});
        let method = payload.method || 'read';
        if (method == "init" || method == "sync" || method.indexOf("_") == 0){
            throw new Error("method not supported");
        }
        let permission = Model.permissions();
        permission.search = permission.read;
        if (permission[method] !== true){
            req.required(permission[method]);
        }
        let args = payload.args || [];
        //sanity
        for(let arg of args){
            for(let k of Object.keys(arg)){
                if (k.indexOf("_") == 0) {
                    delete arg[k];
                }
            }
        }
        const Print = req.db.getModel("res.printable", {user: req.user});
        res.setHeader('x-filename', encodeURIComponent(`${payload.filename}-${moment().unix()}`));
        let opts = {};
        args.push(opts);
        let record = await Model[method](...args);
        if (method == 'search'){
            let opts = args[1];
            if (opts && opts.post_join_process && opts.joins){
                for(let join of opts.joins){
                    const Model = req.db.getModel(join.to);
                    if (typeof Model._post_join_process == 'function'){
                        await Model._post_join_process(record, join.as);
                    }
                }
            }
        }

        let columns = payload.columns;
        if (!columns){
            columns = Object.keys(record[0]);
        }
        if (payload.template){
            let template = await Print.findById(payload.template);
            template.template = await templateFile(req, template.template);

            let meta = {};
            if (typeof Model[method + "_meta"] == 'function'){
                meta = await Model[method + "_meta"](...args);
            }

            Print.printToRes(res, template, {
                rows: record,
                meta
            }, {
                format: payload.format,
                filename: `${encodeURIComponent(payload.filename)}-${moment().unix()}`
            })
        }else{
            Print.print_table_to_res(res, {columns}, record, {
                format: payload.format,
                filename: `${encodeURIComponent(payload.filename)}-${moment().unix()}`
            })
        }
    } catch (error) {
        req.core.logger.error(error, "export excel error");
        next(error);
    }
}

/**
 * input: model, ids, domains
 */
ctrl.export = async function(req, res, next){
    try {
        let data = req.body;
        req._usage_object.info.body = data;
        //restrict access to model by user/roles
        let model = req.db.getModel(req.body.model, {user: req.user});
        let permission = model.permissions();
        if (permission.read !== true){
            req.required(permission.read, permission.write);
        }
        data.options = data.options || {};
        let keys = Object.keys(data.options);
        for(let key of keys){
            if (key.indexOf("_") == 0){
                delete data.options[key];
            }
        }
        //TODO: exclude sensitive data
        let items = [];
        if (data.ids && data.ids.length > 0){
            //export by selected ids
            items = await model.search([['id', 'IN', data.ids]]);
        }else{
            //export all items by domains
            if (data.method){
                //this method is expected to compatible for use with datasource
                //component. so, .items should be there.
                items = (await model[data.method](data.domains, data.options)).items;
            }else{
                items = await model.search(data.domains, data.options);
            }
        }
        if (data.filetype == 'xlsx'){
            const Print = req.db.getModel("res.printable", {user: req.user});
            let filename = model.name;
            res.setHeader('x-filename', encodeURIComponent(`${filename}-${moment().unix()}`));
            let columns = data.columns;
            if (!columns){
                columns = Object.keys(items[0]);
            }
            Print.print_table_to_res(res, {columns}, items, {
                format: 'excel',
                filename: `${encodeURIComponent(filename)}-${moment().unix()}`
            })
            return;
        }
        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', `attachment; filename="${data.model}-${moment().unix()}.csv"`);
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Pragma', 'no-cache');
        stringify(items, {header: true, cast: {
            date: function(val, context){
                return moment(val).format('YYYY-MM-DD HH:mm:ss')
            }
        }}).pipe(res);
    } catch (error) {
        res.status(500).json({message: error.message});
    }
}

ctrl.subscribe = async function(req, res, next){
    try{
        if (!req.query.model || !req.query.event){
            return res.status(400).json({});
        }
        //default is permissive
        let model = req.db.getModel(req.query.model, {user: req.user});
        let permission = model.permissions();
        if (permission[`evt_${req.query.event}`]){
            req.required(permission[`evt_${req.query.event}`]);
        }else{
            req.required(permission.read, permission.write);
        }
        const headers = {
            'Content-Type': 'text/event-stream',
            'Connection': 'keep-alive',
            'Cache-Control': 'no-cache'
        };
        res.writeHead(200, headers);
        res.write('event:ping\ndata:\n\n');
        //send message to keep alive.
        let to = setInterval(() => {
            res.write('event:ping\ndata:\n\n');
        }, 15_000);

        let _channel = `${req.query.model}:${req.query.event}`;
        const listener = (message) => {
            if (req.query.id && req.query.id != message.id){
                return;
            }
            res.write(`data: ${JSON.stringify(message)}\n\n`);
        }
        req.db.on(_channel, listener);
        req.db.on('effects:close', function(){
            res.write('event:restart\ndata:\n\n');
        })
        req.on('close', () => {
            clearInterval(to);
            req.db.off(_channel, listener); 
        });
    }catch(e){
        next(e);
    }
}

const Cell = require('aspose.cells.node');
ctrl.read_file = async function(req, res, next){
    try{
        if (req.file){
            let ext = path.extname(req.file.originalname);
            if (ext != ".xlsx" && ext != ".xls"){
                throw new Error("Chỉ hỗ trợ file excel");
            }
            //req.file.path
            let wb = new Cell.Workbook(req.file.path);
            let cells = wb.getWorksheets().get(0).getCells();
            
            let maxCol = cells.getMaxColumn();
            let maxRow = cells.getMaxRow();
            //read header
            let headers = [];
            for(let i=0; i<=maxCol; i++){
                let cell = cells.get(0, i).getValue();
                if (cell && typeof cell === 'string'){
                    headers.push({field: cell.trim(), col: i});
                }
            }
            let rows = [];
            for(let i=1; i<=maxRow; i++){
                let row = {};
                for(header of headers){
                    let cell = cells.checkCell(i, header.col);
                    if (!cell.isNull()){
                        row[header.field] = cell.getValue();
                    }
                }
                rows.push(row);
            }
            res.json({
                headers,
                rows,
                rowcount: maxRow,
                message: 'Thành công'
            })
        }else{
            throw new Error('No file provided');
        }
    }catch(e){
        req.core.logger.error({err: e.message}, 'request error');
        res.status(500).json({message: e.message});
    }
}

//import
ctrl.import_preview = async function(req, res, next){
    try{
        if (req.file){
            let model = req.db.getModel(req.body.model, {user: req.user});
            let ext = path.extname(req.file.originalname);
            if (ext != ".xlsx" && ext != ".xls"){
                throw new Error("Chỉ hỗ trợ file excel");
            }
            //req.file.path
            let wb = new Cell.Workbook(req.file.path);
            let cells = wb.getWorksheets().get(0).getCells();
            
            let maxCol = cells.getMaxColumn();
            let maxRow = cells.getMaxRow();
            //read header
            let headers = [];
            for(let i=0; i<=maxCol; i++){
                let cell = cells.get(0, i).getValue();
                if (cell && typeof cell === 'string'){
                    headers.push({field: cell, col: i});
                }
            }
            //read first 10 lines
            let preview = maxRow > 10 ? 10 : maxRow;
            let previews = [];
            for(let i=1; i<=preview; i++){
                let row = {};
                for(header of headers){
                    let cell = cells.checkCell(i, header.col);
                    if (!cell.isNull()){
                        row[header.field] = cell.getValue();
                    }
                }
                previews.push(row);
            }
            // XECA (ADR XK-0007): lưu file chờ nhập vào app.storage — bước nhập có thể rơi vào pod khác
            await req.db.app.storage.put(importKey(req.file.filename), {file: req.file.path});
            await fs.remove(req.file.path);
            res.json({
                file: req.file.filename,
                headers,
                previews,
                rowcount: maxRow,
                columns: model.importable_fields(),
                message: 'Thành công'
            })
        }else{
            throw new Error('No file provided');
        }
    }catch(e){
        req.core.logger.error({err: e.message}, 'request error');
        res.status(500).json({message: e.message});
    }
}

function travel(obj, path, val){
    let props;
    if (typeof path == 'string'){
        props = path.split('.');
    }else{
        props = path;
    }
    if (props.length == 0){
        return obj;
    }
    let prop = props[0];
    //if prop is an array
    if (/^[a-zA-Z_][a-zA-Z0-9_-]*\[\d+\]$/.test(prop)){
        let a = prop.slice(0, -1).split('[');
        prop = a[0];
        let i = parseInt(a[1]);
        if (!obj[prop]){
            obj[prop] = [];
        }
        if (props.length == 1 && val !== undefined && val !== null){
            return obj[prop][i] = val;
        }
        if (!obj[prop][i]){
            obj[prop][i] = {};
        }
        return travel(obj[prop][i], props.slice(1), val);
    }else{
        if (!obj[prop]){
            obj[prop] = {};
        }
        if (props.length == 1 && val !== undefined){
            return obj[prop] = val;
        }
        return travel(obj[prop], props.slice(1), val);
    }
}
ctrl.import = async function(req, res, next){
    try{
        let model = req.db.getModel(req.body.model, {user: req.user});
        req._usage_object.action = `[${req.body.model}]`;
        let permission = model.permissions();
        if (permission.write !== true){
            req.required(permission.write, permission.import);
        }
        // XECA (ADR XK-0007): file chờ nhập nằm trong app.storage (tmp/imports/<tên multer>).
        // importKey chỉ nhận tên multer (32 hex) — trước đây req.body.file ghép thẳng vào đường dẫn.
        const storage = req.db.app.storage;
        const key = importKey(req.body.file);
        let file = await storage.toLocalFile(key);
        let wb = new Cell.Workbook(file);
        let cells = wb.getWorksheets().get(0).getCells();
        
        let maxCol = cells.getMaxColumn();
        let maxRow = cells.getMaxRow();
        //read header
        let headers = [];
        for(let i=0; i<=maxCol; i++){
            let cell = cells.get(0, i).getValue();
            if (cell && typeof cell === 'string'){
                headers.push({field: cell, col: i});
            }
        }
        let success = [], failed = [];
        const data = {};
        for(let i=1; i<=maxRow; i++){
            try{
                let row = {};
                for(header of headers){
                    let cell = cells.checkCell(i, header.col);
                    if (!cell.isNull()){
                        travel(row, header.field, cell.getValue());
                    }
                }
                if (row.external_id){
                    row._row_number = i;
                    if (data[row.external_id]){
                        data[row.external_id].push(row);
                    }else{
                        data[row.external_id] = [row];
                    }
                }else{
                    let rs = await model._import(row);
                    success.push(rs);    
                }
            }catch(e){
                failed.push({row: i, message: e.message})
            }
        }
        for(const row of Object.values(data)){
            try {
                let rs;
                if (row.length == 1){
                    rs = await model._import(row[0]);
                }else{
                    rs = await model._import(row);
                }
                success.push(rs);
            } catch (e) {
                failed.push({row: row._row_number, message: e.message})
            }
        }
        res.json({ok: true, success, failed});
        await storage.remove(key);
        if (await storage.isRemote()) await fs.remove(file);
    }catch(e){
        if (res.headersSent){
            req.core.logger.error({err: e.message}, 'import cleanup failed');
            return;
        }
        res.status(500).json({message: e.message});
    }
}

/**
 * General file upload handler
 * @param {*} req 
 * @param {*} res 
 * @param {*} next 
 */

const MIME_DOCS = [
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/pdf',
]
ctrl.upload = async function(req, res, next){
    try{
        if (req.file){
            switch(req.query.type){
                case "doc": 
                    if (!MIME_DOCS.includes(req.file.mimetype)){
                        fs.remove(req.file.path, e => {});
                        throw new Error("Invalid document type")
                    }
                    break;
                case "image": 
                    if (req.file.mimetype.indexOf("image/") != 0){
                        fs.remove(req.file.path, e => {});
                        throw new Error("Invalid image file type")
                    }
                    break;
                default:
                    if (!MIME_DOCS.includes(req.file.mimetype) && req.file.mimetype.indexOf("image/") != 0){
                        fs.remove(req.file.path, e => {});
                        throw new Error("Invalid file type")
                    }
                    break;
            }
            // XECA (ADR XK-0007): lưu vào app.storage NGAY trong request này. Trước đây file nằm ở
            // /tmp/multer chờ request sau (res.notes) chuyển đi — với 2 pod request sau có thể rơi vào pod
            // khác; ảnh checkpoint trên web thì không bao giờ được chuyển (404).
            const {key, url} = await req.db.app.storage.put(attachmentKey(req.file.originalname),
                {file: req.file.path}, {contentType: req.file.mimetype});
            await fs.remove(req.file.path);
            let safename = path.basename(key);
            res.json({
                originalname: req.file.originalname,
                safename,
                encoding: req.file.encoding,
                mimetype: req.file.mimetype,
                filename: req.file.filename,
                url,
                size: req.file.size
            });
        }else{
            throw new Error('No file provided');
        }
    }catch(e){
        req.core.logger.error({err: e.message}, 'request error');
        res.status(500).json({message: e.message});
    }
}

ctrl.docs = async function(req, res, next){
    const fs = require('fs'), marked = require('marked');
    let filename = req.params.file.endsWith(".md") ? req.params.file : req.params.file + ".md";
    let module_dir = path.resolve(__dirname, "../");
    let file;
    let docs = [];
    file = path.join(module_dir, req.params.folder, "docs", filename);
    if (!fs.existsSync(file)){
        throw new Error("Not found");
    }

    //const hljs = require('highlight.js');
    let content = fs.readFileSync(file).toString();
    // Set options
    // `highlight` example uses https://highlightjs.org

    var renderer = new marked.Renderer();
    var toc = [];
    renderer.heading = function(args) {
        const {text, level, raw} = args;
        var anchor = this.options.headerPrefix + raw.toLowerCase().replace(/[^\w]+/g, '-');
        toc.push({
            anchor: anchor,
            level: level,
            text: text,
        });
        return `<h${level} id="${anchor}">${text}</h${level}>\n`;
    };
    renderer.link = function(href, title, text){
        if (title == 'include' && href.endsWith('.md')){
            let include;
            if (href.startsWith('/')){
                include = path.join(module_dir, '../docs', href);
            }else{
                include = path.join(path.dirname(file), href);
            }
            let includeContent = fs.readFileSync(include).toString();
            return marked.parse(includeContent);
        }else{
            return `<a href="${href}" title="${title}">${text}</a>`
        }
    }
    

    marked.setOptions({
        renderer: renderer,
        // highlight: function(code, lang) {
        //     const language = hljs.getLanguage(lang) ? lang : 'plaintext';
        //     return hljs.highlight(code, { language }).value;
        // },
        pedantic: false,
        gfm: true,
        breaks: false,
        sanitize: false,
        smartLists: true,
        smartypants: false,
        xhtml: false
    });
    let html = marked.parse(content);
    toc.map(t => {
        t.text = t.text.replace(/<[^>]*>?/gm, '');
    })
    res.render('system:docs', {
        html, toc, docs
    });
},

module.exports = ctrl;
