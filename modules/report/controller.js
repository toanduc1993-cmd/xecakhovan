const core = require('template-core');
var ctrl = {};
const _actions = require('./auth');
const vm = require('node:vm');
const moment = require('moment');
const path = require('path');
const stringify = require('csv-stringify');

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

ctrl.getData = async function(req, res, next){
    try {
        req.required(_actions.VIEW);
        let data = req.body;
        const Report = req.db.getModel('rp.basic', {user: req.user});
        //chuyen ra ngoai de lay script.
        //neu khong co quyen edit script thi se chay script tu database.
        let report, script;
        if (data.report_id || data.options.report_id) {
            report = await Report.findById(data.report_id || data.options.report_id);
            script = report.script;
        }
        if (!req.allowTo(_actions.MANAGE) || data.report_id){
            if (!report.read_options){
                report.read_options = {};
            }
            if (data.report_id){
                data.domains = data.domains.concat(report.domains);
            }
            data.model = report.model;
            let options = {
                fields: report.fields.filter(f => f.computed !== true && f.col),
                joins:  report.joins,
                orderBy: report.orderby.split(/[,\s]/).map(f => f.trim()).filter(f => f),
                groupby: report.groupby.split(/[,]/).map(f => f.trim()).filter(f => f),
                summary: report.read_options.summary,
            }
            if (options.orderBy.length < 2){
                delete options.orderBy;
            }
            if (options.groupby.length < 1){
                delete options.groupby;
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
        const Model = req.db.getModel(data.model, {user: {admin: true}});
        let count = 0;
        let items = await Model.search(data.domains, data.options);
        if (data.fetchall) {
            count = items.length;
        } else if (data.options.limit > items.length) {
            count = items.length + data.options.offset;
        } else {
            count = await Model.count(data.domains, data.options);
        }
        if (Array.isArray(summary) && summary.length > 0){
            let sum_options = {
                fields: data.options.fields.filter(f => summary.includes(f.as)).map(f => { 
                    if (f.func){
                        return f;
                    }
                    f.func = "sum"; 
                    return f
                }),
                joins:  data.options.joins,
                orderBy: [],
            }
            summary = await Model.first(data.domains, sum_options);
        }
        if (script){
            try {
                async function call_model(model, method, args){
                    let res = await req.db.call_model_method(model, method, args);
                    return res;
                }
                await vm.runInContext(script, vm.createContext({rows: items, app: {call_model}}));
            } catch (error) {
                console.log(error)
            }
        }

        res.json({
            data: items,
            meta: {
                page: data.page,
                pages: parseInt(Math.ceil(count / data.perpage)),
                perpage: data.perpage,
                total: parseInt(count),
                summary,
            }
        });
    } catch (error) {
        console.log(error);
        next(error);
    }
}

ctrl.exportFile = async function(req, res, next){
    try {
        req.required(_actions.VIEW);
        let data = req.body;
        const Report = req.db.getModel('rp.basic', {user: req.user});
        let report;
        if (data.options.report_id){
            report = await Report.findById(data.options.report_id);
        }
        if (!req.allowTo(_actions.MANAGE)){
            data.model = report.model;
            let options = {
                fields: report.fields.filter(f => f.computed !== true && f.col),
                joins:  report.joins,
                orderBy: report.orderby.split(/[,\s]/).map(f => f.trim()).filter(f => f),
                groupby: report.groupby.split(/[,]/).map(f => f.trim()).filter(f => f),
            }
            if (options.orderBy.length < 2){
                delete options.orderBy;
            }
            if (options.groupby.length < 1){
                delete options.groupby;
            }
            data.options = Object.assign({}, report.read_options, options);
        }
        const Model = req.db.getModel(data.model, {user: {admin: true}});
        if (data.ids && data.ids.length > 0){
            //export by selected ids
            domains.push(['id', 'IN', data.ids]);
        }
        data.options.limit = 0;
        let items = await Model.search(data.domains, data.options);
        if (report && report.script){
            try {
                async function call_model(model, method, args){
                    let res = await req.db.call_model_method(model, method, args);
                    return res;
                }
                await vm.runInContext(report.script, vm.createContext({rows: items, app: {call_model}}));
            } catch (error) {
                console.log(error)
            }
        }
        if (data.format && data.format != 'csv'){
            const Print = req.db.getModel("res.printable", {user: {admin: true}});
            let filename = report.name;
            res.setHeader('x-filename', encodeURIComponent(`${filename}-${moment().unix()}`));
            let columns = data.columns;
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
                if (report && report.timestamp){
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

                if (typeof Model["search_meta"] == 'function'){
                    meta = await Model.search_meta(data.domains, data.options);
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
