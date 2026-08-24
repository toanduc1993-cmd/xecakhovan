const fs = require('fs');
const ctrl = {};
const _actions = require('./auth');
const vm = require('node:vm');
const moment = require('moment');
const path = require('path');
const stringify = require('csv-stringify');
const cache = require('./cache');

ctrl.startpage = async function (req, res, next) {
    try {
        req.required(_actions.VIEW);

        const Basic = req.db.getModel('rp.basic');
        const groups = await Basic.groups();

        res.render('report:basic/list', {groups: groups.map(g => g.group_label).filter(g => !!g)});
    } catch (e) {
        next(e)
    }
}

ctrl.import = async function(req, res, next){
    try{
        let Model = req.db.getModel(req.query.model);
        if (!fs.existsSync('/tmp/multer')){
            fs.mkdir('/tmp/multer', () => {});
        }
        return res.render('system:import', {
            model: req.query.model,
            columns: Model.importable_fields()
        })
    }catch(e){
        next(e);
    }
}

function pivot(data, report){
    let pivot_data = {};
    let items = data;
    const pivot = report.meta.pivot;
    const headers = pivot.group_by.map(t => []);
    const total = {};
    for(let item of items){
        let key = item[pivot.key];
        if (Array.isArray(pivot.key)){
            key = pivot.key.map(k => item[k]).join('_');
        }
        if (!pivot_data[key]){
            pivot_data[key] = item;
        }
        if (item._style){
            pivot_data[key]._style = Object.assign(pivot_data[key]._style, item._style);
        }
        for(let i=0; i< pivot.group_by.length; i++){
            let values = headers[i];
            if (!values.find(h => h.label == item[pivot.group_by[i]])){
                values.push({
                    label: item[pivot.group_by[i]], 
                    val: item._sortkey,
                    rowspan: 1, 
                    colspan: pivot.values.length
                });
            }
        }
        let group_key = pivot.group_by.map(k => item[k]).join(";");
        let total_key = group_key.replace(item[pivot.group_by[0]], pivot.total_label);
        for(let v of pivot.values){
            if (!pivot_data[key][total_key+v]){
                pivot_data[key][total_key+v] = 0;
            }
            if (!isNaN(item[v])){
                pivot_data[key][total_key+v] += parseFloat(item[v]);
            }
            if (!total[group_key+v]){
                total[group_key+v] = parseFloat(item[v]);
            }else{
                total[group_key+v] += parseFloat(item[v]);
            }
            if (!pivot_data[key][group_key+v]){
                pivot_data[key][group_key+v] = item[v];
            }else{
                if (isNaN(item[v]) || isNaN(pivot_data[key][group_key+v])){
                    continue;
                }
                pivot_data[key][group_key+v] = parseFloat(pivot_data[key][group_key+v]) + parseFloat(item[v]);
            }
        }
    }
    if (pivot.sort_header){
        headers[0] = headers[0].sort((a, b) => a.val - b.val);
    }
    if (pivot.total_label){
        headers[0].push({
            label: pivot.total_label,
            rowspan: 1, 
            colspan: pivot.values.length
        });
    }

    //cal row span.
    let _colspan = pivot.values.length;
    for(let i=headers.length-1; i>=0; i--){
        for(let header of headers[i]){
            header.colspan = _colspan;
        }
        _colspan = _colspan * headers[i].length;
    }

    let keys = []
    function build(i, pre){
        for(let h of headers[i]){
            let val = [pre, h.label].filter(p => p).join(';');
            if (i+1 < headers.length){
                build(i+1, val);
            }else{
                keys.push(val);
            }
        }
    }
    build(0, null);
    
    let repeat = headers[0].length;
    for(let i=1; i<headers.length; i++){
        let start = headers[i].splice(0)
        for(let r=0; r<repeat; r++){
            headers[i] = headers[i].concat(JSON.parse(JSON.stringify(start)));
        }
        repeat = headers[i].length;
    }

    //Khi có calculate thì số lượng các cột trong mỗi nhóm sẽ tăng
    //Cần xem xét lại công thức tính số lượng tăng sao cho chuẩn.
    //Cách hiện tại tạm thời vẫn đúng.
    if (pivot.calculate){
        for(let i=0; i<headers.length; i++){
            let span_expand = keys.length / headers[i].length;
            for(let j=0; j<headers[i].length; j++){
                if (j==0){
                    headers[i][j].colspan += (span_expand - 1);
                }else{
                    headers[i][j].colspan += span_expand;
                }
            }
        }
    }

    let values = [];
    for(let i=0; i<keys.length; i++){
        let k = keys[i];
        for(let v of pivot.values){
            let f = report.fields.find(c => c.as == v);
            values.push({
                label: f.label, 
                format: f.format,
                as: k+v,
                colspan: 1, rowspan: 1,
                key: k
            });
        }
        if (pivot.calculate && i > 0){
            values.push({
                label: pivot.calculate.label,
                notes: pivot.calculate.notes,
                format: pivot.calculate.format || 'number:0[.]0',
                as: k+pivot.calculate.type,
                colspan: 1, rowspan: 1
            });
        }
    }
    if (pivot.column_alias){
        for (let i=0; i<values.length; i++){
            if (!values[i].notes){
                values[i].notes = `(${i+1})`;
            }
        }
    }
    headers.push(values);
    headers[0] = report.fields.filter(f => pivot.columns.includes(f.as)).map(f => { 
        return {label: f.label, rowspan: pivot.group_by.length + 1, colspan: 1}
    }).concat(headers[0]);

    items = Object.values(pivot_data);
    //thêm sub total.
    if (pivot.subtotal){
        let total_keys = Object.keys(total);
        let items_ = [];
        let key = null;
        let sub = {};
        let subindex = 1;
        for(let item of items){
            let newkey = pivot.subtotal.map(t => item[t]).join("-");
            if (newkey != key){
                if (key){
                    items_.push(sub);
                    subindex = 1;
                }
                sub = {
                    subtotal: true
                };
                for(let k of total_keys){
                    sub[k] = (item[k] || 0);
                }
                sub[pivot.subtotal[0]] = 'Tổng ' + pivot.subtotal.map(t => item[t]).join(" ");
                key = newkey;
            }else{
                for(let k of total_keys){
                    sub[k] += (item[k] || 0);
                }
            }
            item.subindex = subindex++;
            items_.push(item);
        }
        items_.push(sub);
        items = items_;
    }
    if(pivot.calculate){
        for(let item of items){
            for(let i=1; i<keys.length; i++){
                let base = item[keys[i-1]+pivot.calculate.value];
                if (base != 0){
                    switch(pivot.calculate.type){
                        case 'percent_diff':
                            item[keys[i]+pivot.calculate.type] = (item[keys[i]+pivot.calculate.value] - base) / base;
                            break;
                        case 'percent_change':
                            item[keys[i]+pivot.calculate.type] = item[keys[i]+pivot.calculate.value] / base;
                            break;
                    }
                }
            }
        }
        for(let i=1; i<keys.length; i++){
            let base = total[keys[i-1]+pivot.calculate.value];
            if (base != 0){
                switch(pivot.calculate.type){
                    case 'percent_diff':
                        total[keys[i]+pivot.calculate.type] = (total[keys[i]+pivot.calculate.value] - base) / base
                        break;
                    case 'percent_change':
                        total[keys[i]+pivot.calculate.type] = total[keys[i]+pivot.calculate.value] / base
                        break;
                }
            }
        }
    }
    if (pivot.columns[0] == '$index'){
        total[pivot.columns[1]] = 'Tổng';
    }else{
        total[pivot.columns[0]] = 'Tổng';
    }

    const cols = pivot.columns.map(c => {
        let f = report.fields.find(ff => ff.as == c);
        return {
            as: c,
            label: f.label,
            format: f.format,
        };
    })

    //đảm bảo dòng đầu tiên có dữ liệu của tất cả các trường.
    for(let v of values){
        if (!items[0][v.as]){
            items[0][v.as] = null;
        }
    }

    const count = items.length;
    return {
        data: items,
        meta: {
            headers,
            columns: cols.concat(values),
            total: parseInt(count),
            summary: pivot.summary ? total : null,
        }
    };
}

ctrl.getData = async function(req, res, next){
    try {
        req.required(_actions.VIEW, 'rp_read_data');
        let data = req.body;
        const client_options = data.options || {};
        const Report = req.db.getModel('rp.basic', {user: req.user});
        //chuyen ra ngoai de lay script.
        //neu khong co quyen edit script thi se chay script tu database.
        let report, script;
        if (data.report_id || data.options.report_id) {
            report = await Report.findById(data.report_id || data.options.report_id);
            script = report.script;
            req._usage_object.object_id = report.id;
        }
        if (!req.allowTo(_actions.MANAGE) || data.report_id){
            if (!report.read_options){
                report.read_options = {};
            }
            if (data.report_id){
                data.domains = data.domains.concat(report.domains);
            }
            data.model = report.model;
            //Không thể dùng space để tách orderby vì sẽ có "desc nulls first"
            let options = {
                fields: report.fields.filter(f => f.computed !== true && f.col),
                joins:  report.joins,
                orderBy: report.orderby.split(/[,]/).map(f => f.trim()).filter(f => f),
                groupby: report.groupby.split(/[,]/).map(f => f.trim()).filter(f => f),
                summary: report.read_options.summary,
            }
            if (options.orderBy.length < 2){
                delete options.orderBy;
            }
            if (options.groupby.length < 1){
                delete options.groupby;
            }
            //User vẫn được phép thay đổi groupby, orderby và các trường dữ liệu nằm
            //trong danh sách các trường đã được định nghĩa.
            if (data.options.groupby){
                options.groupby = data.options.groupby;
            }
            if (data.options.orderBy){
                options.orderBy = data.options.orderBy;
            }
            if (data.options.fields){
                options.fields = report.fields.filter(f => data.options.fields.find(ff => ff.col == f.col));
            }
            if (report.timestamp){
                if (data.options.dates_start){
                    data.domains.unshift([report.timestamp, '>=', data.options.dates_start]);
                }
                if (data.options.dates_end){
                    data.domains.unshift([report.timestamp, '<=', data.options.dates_end]);
                }
            }
            data.options = Object.assign({}, report.read_options, options);
        }else{
            if (req.allowTo(_actions.EDIT_SCRIPT) && data.options.script){
                script = data.options.script;
            }
        }
        let summary = data.options.summary;

        if (report && report.meta && report.meta.pivot){
            data.fetchall = true;
        }

        if (!data.fetchall) {
            if (data.page && data.page > 0) {
                data.options.offset = (data.page - 1) * data.perpage;
            } else {
                data.page = 1;
                data.options.offset = 0;
            }
            if (data.perpage) {
                data.options.limit = data.perpage;
            } else {
                data.perpage = 20;
                data.options.limit = 20;
            }
        }

        //người có quyền xem báo cáo có thể read tất cả table.
        //nếu không có quyền quản lí báo cáo thì sẽ bị chặn ở bước trên
        for(let d of data.domains){
            if (d[2] == '$user'){
                d[2] = req.user.id;
            }
        }

        // Producer: chạy toàn bộ query + script + pivot, trả về đúng object response cuối cùng.
        async function runReport() {
            const Model = req.db.getModel(data.model, {user: {admin: true}});
            let items = await Model.search(data.domains, data.options);
            let count;
            if (data.fetchall) {
                count = items.length;
            } else if (data.options.limit > items.length) {
                count = items.length + data.options.offset;
            } else {
                count = await Model.count(data.domains, data.options);
            }
            let localSummary = summary;
            if (Array.isArray(localSummary) && localSummary.length > 0){
                let sum_options = {
                    fields: data.options.fields.filter(f => localSummary.includes(f.as)).map(f => {
                        if (f.func){
                            return f;
                        }
                        f.func = "sum";
                        return f;
                    }),
                    joins:  data.options.joins,
                    orderBy: [],
                };
                localSummary = await Model.first(data.domains, sum_options);
            }
            if (script){
                try {
                    async function call_model(model, method, args){
                        try {
                            return req.db.call_model_method(model, method, args);
                        } catch (error) {
                            return null;
                        }
                    }
                    await vm.runInContext(script, vm.createContext({
                        rows: items,
                        app: { call_model },
                        libs: { moment },
                        report,
                        summary: localSummary,
                        dates: client_options.meta && client_options.meta.dates ? client_options.meta.dates : {},
                    }));
                } catch (error) {
                    req.core.logger.error({err: error.message}, 'report error');
                }
            }
            if (report && report.meta && report.meta.pivot){
                return pivot(items, report);
            }
            return {
                data: items,
                meta: {
                    page: data.page,
                    pages: parseInt(Math.ceil(count / data.perpage)),
                    perpage: data.perpage,
                    total: parseInt(count),
                    summary: localSummary,
                }
            };
        }

        // ===== Cache gate: 2 lớp (server opt-out + client opt-in) =====
        // NOTE: data.options đã bị overwrite ở line 336 (merged với report.read_options).
        // Các flag use_cache / force_refresh / dates_end đọc từ client_options (snapshot của req.body.options gốc).
        const cfg = cache.getConfig(req.core);
        const useCacheRequested = client_options.use_cache === true;
        const inlineScriptByManager = req.allowTo(_actions.MANAGE) && !!client_options.script;
        const skipModelMatch = cfg.skip_models && cfg.skip_models.indexOf(data.model) >= 0;
        const useCache = useCacheRequested && !cfg.disabled && !inlineScriptByManager && !skipModelMatch;

        if (!useCache) {
            const payload = await runReport();
            if (useCacheRequested) {
                const reason = cfg.disabled ? 'server_disabled'
                    : inlineScriptByManager ? 'manage_inline_script'
                    : skipModelMatch ? 'skip_model'
                    : 'bypass';
                cache.attachCacheMeta(payload, cache.bypassMeta(reason));
            }
            return res.json(payload);
        }

        // Tier dựa vào dates_end gốc từ client (data.options đã bị wipe).
        const tier = cache.computeTTL(client_options, report, cfg);
        if (tier.disable) {
            const payload = await runReport();
            cache.attachCacheMeta(payload, cache.bypassMeta('cache_policy_disable'));
            return res.json(payload);
        }

        const epoch = await cache.getModelEpoch(req.db.redis, data.model);
        const key = cache.buildCacheKey({ report, data, user: req.user, epoch, script });
        const forceRefresh = client_options.force_refresh === true;

        const wrapped = await cache.withCache(
            req.db,
            key,
            tier,
            runReport,
            {
                forceRefresh,
                singleFlightTtlMs: cfg.single_flight_ttl_ms,
                logger: req.core.logger,
            }
        );
        const cacheMeta = wrapped.cacheMeta;
        cacheMeta.tier = tier.tier;
        if (forceRefresh) cacheMeta.reason = 'force_refresh';
        cache.attachCacheMeta(wrapped.payload, cacheMeta);
        return res.json(wrapped.payload);

    } catch (error) {
        req.core.logger.error({err: error.message}, 'report error');
        next(error);
    }
}

/**
 * Giới hạn của endpoint xuất bảng: client gửi nguyên dữ liệu đang hiển thị lên nên phải chặn
 * payload quá khổ (bodyParser giới hạn 10mb ở core/index.js — vượt là 413 khó hiểu cho user).
 */
const EXPORT_TABLE_MAX_ROWS = 20000;
const EXPORT_TABLE_MAX_COLUMNS = 100;

/**
 * Xuất ra .xlsx đúng bảng đang hiển thị trên chart-table của dashboard.
 *
 * Vì sao nhận rows từ client mà không query lại: chart-table đã tải toàn bộ dữ liệu (fetchall)
 * rồi lọc/tìm kiếm ở client, nên chỉ có client mới biết chính xác "đang hiển thị cái gì".
 * Query lại theo report_id sẽ ra file khác với màn hình khi user đang gõ ô tìm kiếm.
 * Dữ liệu này vốn do chính user vừa đọc được qua rp-data nên không có rò rỉ mới; quyền vẫn
 * kiểm tra như khi đọc dữ liệu báo cáo.
 *
 * Body: { filename, columns: [{col, label}], rows: [{<col>: value}] }
 */
ctrl.exportTable = async function(req, res, next){
    try {
        req.required(_actions.VIEW, 'rp_read_data');
        const body = req.body || {};
        const rows = Array.isArray(body.rows) ? body.rows : null;
        const columns = Array.isArray(body.columns) ? body.columns : null;
        function bad(message){
            const e = new Error(message);
            e.code = 400;
            return e;
        }
        if (!columns || columns.length === 0){
            throw bad('Thiếu danh sách cột để xuất dữ liệu');
        }
        if (!rows || rows.length === 0){
            throw bad('Không có dữ liệu để xuất');
        }
        if (columns.length > EXPORT_TABLE_MAX_COLUMNS){
            throw bad(`Số cột vượt giới hạn ${EXPORT_TABLE_MAX_COLUMNS}`);
        }
        if (rows.length > EXPORT_TABLE_MAX_ROWS){
            throw bad(`Số dòng (${rows.length}) vượt giới hạn ${EXPORT_TABLE_MAX_ROWS}. Hãy thu hẹp khoảng ngày hoặc bộ lọc rồi xuất lại.`);
        }
        const cols = columns.map(c => {
            const col = c && c.col != null ? String(c.col) : '';
            if (!col){
                throw bad('Cột không hợp lệ (thiếu "col")');
            }
            return {col, label: c.label != null ? String(c.label) : col};
        });
        //filename bị nối thẳng vào đường dẫn file tạm VÀ vào header Content-disposition trong
        //print_table_to_res → chỉ cho ASCII an toàn (ký tự có dấu trong header làm Node ném
        //ERR_INVALID_CHAR; tên file người dùng thấy do client tự đặt khi lưu blob).
        let filename = String(body.filename || 'export').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+/, '').slice(0, 100);
        if (!filename){
            filename = 'export';
        }
        const Print = req.db.getModel('res.printable', {user: req.user});
        res.setHeader('x-filename', encodeURIComponent(`${filename}.xlsx`));
        Print.print_table_to_res(res, {columns: cols}, rows, {
            format: 'excel',
            filename,
        });
    } catch (error) {
        //Endpoint này chỉ gọi bằng XHR: trả JSON để client hiện đúng lý do (error handler
        //toàn cục render trang HTML — client đọc blob sẽ không lấy được message nào).
        req.core.logger.error({err: error.message}, 'report export table error');
        res.status(error.code === 400 ? 400 : (error.status || 500)).json({message: error.message});
    }
}

ctrl.exportFile = async function(req, res, next){
    try {
        req.required(_actions.VIEW);
        let data = req.body;
        const client_options = data.options || {};
        const Report = req.db.getModel('rp.basic', {user: req.user});
        let report;
        if (data.options.report_id){
            report = await Report.findById(data.options.report_id);
        }
        if (!req.allowTo(_actions.MANAGE)){
            data.model = report.model;
            //Không thể dùng space để tách orderby vì sẽ có "desc nulls first"
            let options = {
                fields: report.fields.filter(f => f.computed !== true && f.col),
                joins:  report.joins,
                orderBy: report.orderby.split(/[,]/).map(f => f.trim()).filter(f => f),
                groupby: report.groupby.split(/[,]/).map(f => f.trim()).filter(f => f),
            }
            if (options.orderBy.length < 2){
                delete options.orderBy;
            }
            if (options.groupby.length < 1){
                delete options.groupby;
            }
            //User vẫn được phép thay đổi groupby, orderby và các trường dữ liệu nằm
            //trong danh sách các trường đã được định nghĩa.
            if (client_options.groupby){
                options.groupby = client_options.groupby;
            }
            if (client_options.orderBy){
                options.orderBy = client_options.orderBy;
            }
            if (client_options.fields){
                options.fields = report.fields.filter(f => client_options.fields.find(ff => ff.col == f.col));
            }
            data.options = Object.assign({}, report.read_options, options);
        }
        const Model = req.db.getModel(data.model, {user: {admin: true}});
        if (data.ids && data.ids.length > 0){
            //export by selected ids
            data.domains.push(['id', 'IN', data.ids]);
        }
        data.options.limit = 0;
        let items = await Model.search(data.domains, data.options);
        if (report && report.script){
            try {
                async function call_model(model, method, args){
                    try {
                        return req.db.call_model_method(model, method, args);    
                    } catch (error) {
                        return null;
                    }
                }
                await vm.runInContext(report.script, vm.createContext({
                    rows: items, 
                    app: {
                        call_model,
                    },
                    libs: {
                        moment,
                    },
                    report,
                    dates: client_options.meta && client_options.meta.dates ? client_options.meta.dates : {},
                }));
            } catch (error) {
                req.core.logger.error({err: error.message}, 'report error');
            }
        }
        let columns = data.columns;
        if (report && report.meta && report.meta.pivot){
            const pi = pivot(items, report);
            items = pi.data;
            //columns = pi.meta.columns;
            columns = pi.meta.columns.map(c => {
                return {
                    label: c.key ? c.key + ';' + c.label : (c.label || c.as),
                    col: c.as
                }
            });
        }
        if (data.format && data.format != 'csv'){
            const Print = req.db.getModel("res.printable", {user: {admin: true}});
            let filename = report.name;
            res.setHeader('x-filename', encodeURIComponent(`${filename}-${moment().unix()}`));
            if (!columns){
                columns = report.fields.filter(f => f.order > 0).map(f => {
                    return {
                        order: f.order,
                        label: f.label,
                        col: f.as
                    }
                }).sort((a, b) => a.order - b.order);
            }
            if (!columns){
                columns = Object.keys(items[0]).filter(key => {
                    let ky = items[0][key];
                    return ky == null || ky instanceof Date ||  typeof items[0][key] != 'object'
                });
            }
            if (data.template){
                let template = await Print.findById(data.template);
                template.template = path.resolve(path.join("./", template.template));
                let meta = {};
                if (client_options.meta && client_options.meta.dates){
                    meta.date_start = moment(client_options.meta.dates.start).toDate();
                    meta.date_end = moment(client_options.meta.dates.end).toDate();
                }else if (report && report.timestamp){
                    for(let d of data.domains){
                        if (d[0] == report.timestamp){
                            if (d[1] == '>='){
                                meta.start_date = new Date(d[2])
                            }else if (d[1] == '<='){
                                meta.end_date = new Date(d[2])
                            }
                        }
                    }
                }
                template.item_columns = columns;
                if (typeof Model["search_meta"] == 'function'){
                    let mt = await Model.search_meta(data.domains, data.options);
                    meta = Object.assign(meta, mt);
                }
                Print.printToRes(res, template, {
                    rows: items,
                    meta,
                }, {
                    format: data.format,
                    filename: `${encodeURIComponent(data.filename)}-${moment().unix()}`
                })
            }else{
                //let wb = Print.print_table({columns}, items);
                Print.print_table_to_res(res, {columns}, items, {
                    format: data.format,
                    filename: `${encodeURIComponent(filename)}-${moment().unix()}`
                })
            }
            return;
        }
        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', `attachment; filename="${data.name}-${moment().unix()}.csv"`);
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Pragma', 'no-cache');
        stringify(items, {header: true, cast: {
            date: function(val, context){
                return moment(val).format('YYYY-MM-DD HH:mm:ss')
            }
        }}).pipe(res);
    } catch (error) {
        next(error);
    }
}

module.exports = ctrl;
