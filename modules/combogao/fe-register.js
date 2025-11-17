const core = require('template-core'),
    NavigationBuilder = core.NavigationBuilder,
    RouteBuilder = core.RouteBuilder;

const { AppError } = require('template-core/errors');
const p = require('./auth');
var root = {
    id: 'combogao-fe',
    icon: 'fa fa-store-alt ',
    prefix: "/combogao",
    name: 'Combo gạo',
    router: core.Router(),
    models: [
    ]
};
root.install = async function (db) {
}
root.init = function (app) {
}
/**
 * TODO: navigation are currently shared among all instances
 */
var nav = new NavigationBuilder();
var rt = new RouteBuilder(root.prefix);
// root.router.use(async function(req, res, next){
//     res.locals.moduleNavigations = nav.build_pages(nav.pages, req);
//     res.locals.moduleName = root.name;
//     next();    
// });

function get(opts) {
    return function (req, res, next) {
        try {
            req.required(...opts.auth);
            let view;
            if (opts.folder === undefined || opts.folder == '.') {
                view = opts.file;
            } else {
                view = `${opts.folder}/${opts.file}`;
            }
            res.render(`combogao:${view}`, Object.assign({
                recordId: req.query.id
            }, req.params));
        } catch (error) {
            next(error);
        }
    }
}

rt.get('cbg-register', '/', async function (req, res, next) {
    try {
        const Setting = req.db.getModel('res.setting');
        const ttsitekey = await Setting.readStr('cbg.turnstile.sitekey', '');
        const oaurl = await Setting.readStr('cbg.zalo-oa.url', '#');
        const cfBeacon = await Setting.readStr('cbg.cf-beacon', '');
        res.render(`combogao:register`, {
            turnstileKey: ttsitekey,
            oaurl,
            cfBeacon,
        });
    } catch (error) {
        next(error);
    }
});

const ALLOWED_FUNCTIONS = [
    'res.address.entity.search',
    'cbg.pos.search',
    'cbg.pos.provinces',
    'cbg.register.register',
    'cbg.register.submit_otp',
    'cbg.register.resend_otp',
]
rt.post('cbg-execute', '/execute', async function(req, res, next){
    try {
        let data = req.body;
        if (data.method == "init" || data.method == "sync" || data.method.indexOf("_") == 0){
            throw new Error("method not supported");
        }

        //only a set of models and methods are allowed.
        const _function = `${data.model}.${data.method}`;
        if (!ALLOWED_FUNCTIONS.includes(_function)){
            throw new Error('Action denied');
        }

        req._usage_object.action = `[${data.model}].${data.method}`;
        req._usage_object.info.body = data;
        let model = req.db.getModel(req.body.model, {user: req.user});
        let permission = model.permissions();
        permission.search = permission.read;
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

        const userAgent = req.get('User-Agent');
        const ip = req.ip || req.headers['x-forwarded-for'] || req.connection.remoteAddress;
  
        if (data.args && Array.isArray(data.args)){
            for(let arg of data.args){
                for(let p in arg){
                    if (p.indexOf("_") == 0){
                        delete arg[p];
                    }
                }
            }
            data.args[1] = check_join(data.method, data.args[1]);
            data.args.push({
                ip,
                userAgent
            });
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
})

rt.build(root.router);

module.exports = root;