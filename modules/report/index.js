const core = require('template-core'), 
    NavigationBuilder = core.NavigationBuilder,
    RouteBuilder = core.RouteBuilder;

const p = require('./auth');
var root = {
    id: 'report',
    //icon: 'fa fa-shopping-cart',
    prefix: "/admin/report",
    name: 'Báo cáo',
    permissions: p,
    startpage: 'rp-startpage',
    router: core.Router(),
    models: [
        'rp.basic',
        'rp.visual',
        'rp.dashboard',
    ]
};
root.install = async function(db){
    const Setting = db.getModel('res.setting');
    const Enum = db.getModel('res.enum');
    const enums = [
        //{id: 'pu.order.seq',name: 'Đơn mua',module: 'pu',category: Enum.categories.SEQUENCE,evalue: 'pu.order',description: ""},
    ]
    const settings = [
        //{id: 'pu.default_vat', name: 'VAT mặc định (%)', description: '', category: 'pu.default', module: 'pu',datatype:'number', _value: '10'},
    ]
    for(let setting of settings){
        await Setting.write(setting, {write_only: true});
    }
    for(let e of enums){
        await Enum.write(e, {write_only: true});
    }
}
//const worker = require('./worker');
const cache = require('./cache');
let _cache_listener_registered = false;
root.init = function(app){
    //worker.listen(app.db);
    if (_cache_listener_registered) return;
    _cache_listener_registered = true;
    // Epoch bump: any write to a source model invalidates all rpcache entries for that model
    // lazily — existing keys become unreachable (new reads compute a fresh key with the new
    // epoch), memory self-cleans via TTL. O(1) with no SCAN/DEL.
    app.db.on('model:change', function(evt){
        if (!evt || !evt.model) return;
        cache.bumpModelEpoch(app.db.redis, evt.model);
    });
}
/**
 * TODO: navigation are currently shared among all instances
 */
const path = require('path');
var nav = new NavigationBuilder();
var rt = new RouteBuilder(root.prefix);
/**
 * Không cần khai báo stragy jwt hay basic vì module api đã khai báo rồi. ở đây chỉ cần sử dụng
 * là được.
 */
const passport = require('passport');
root.router.use('/api', passport.authenticate(['jwt', 'basic'], { session: false, params: true }));
root.router.use(core.auth.authenticated);
root.router.use(async function(req, res, next){
    //render menu from source module.
    res.locals.moduleName = root.name;
    if (req.query.module){
        try {
            let p = path.join(__dirname, '../', req.query.module);
            if (fs.existsSync(p)){
                const mod = require(p);
                res.locals.moduleNavigations = await mod.build_menu(req);
                res.locals.moduleName = mod.name;
            }else{
                res.locals.moduleNavigations = nav.build(req);        
            }
        } catch (error) {
            res.locals.moduleNavigations = nav.build(req);
        }
    }else{
        res.locals.moduleNavigations = nav.build(req);
    }
    next();    
})

const controller = require('./controller');
//Endpoints cho API
rt.post('rp-data-api', '/api/data', controller.getData);

//Endpoints cho WEB
rt.get('rp-startpage', '/', controller.startpage);
rt.post('rp-data', '/data', controller.getData);
rt.post('rp-export', '/export', controller.exportFile);
rt.post('rp-export-table', '/export-table', controller.exportTable);

const fs = require('fs');


function get(opts) {
    return function (req, res, next) {
        try {
            req.required(...opts.auth);
            let view;
            if (opts.folder == '.'){
                view = opts.file;
            }else{
                view = `${opts.folder}/${opts.file}`;
            }
            res.render(`report:${view}`, Object.assign({}, req.params));
        } catch (error) {
            next(error);
        }
    }
}
rt.get('rp-visual', '/visual', get({folder: 'visual', file: 'list', auth: [p.MANAGE]}));
rt.get('rp-dashboard', '/dashboard', get({folder: 'visual', file: 'dashboard', auth: [p.VIEW]}));
rt.get('rp-dashboard-id', '/dashboard/:id', get({folder: 'visual', file: 'dashboard', auth: [p.VIEW]}));
rt.get('rp-dashboard-list', '/dashboards', get({folder: 'visual', file: 'dashboards', auth: [p.MANAGE]}));
rt.get('rp-view', '/view', get({folder: 'basic', file: 'form', auth: [p.VIEW]}));
rt.get('rp-get', '/:folder/:file', function(req, res, next){
    try {
        req.required('rp_manage', 'rp_' + req.params.folder, `rp_${req.params.folder}_${req.params.file}`);
        let file = path.join(__dirname, 'views', req.params.folder, req.params.file + '.pug');
        if (!fs.existsSync(file)){
            var e = new Error('Not Found');
            e.code = 404;
            throw e;
        }
        if (req.query.id){
            req._usage_object.action = req.query.id;
            req._usage_object.object_id = req.query.id;
        }
        res.render(`report:${req.params.folder}/${req.params.file}`);
    } catch (error) {
        next(error);
    }
});
rt.build(root.router);
nav.register([
    {parent: 'root', id: 'rp-reports', url: "rp-startpage", text: 'Báo cáo', p: p.VIEW},
    {parent: 'root', id: 'rp-dashboard', url: "rp-dashboard", text: 'Dashboard', p: p.MANAGE},
    {parent: 'root', id: 'rp-visual', url: "rp-visual", text: 'Visual', p: p.MANAGE},
    {parent: 'root', id: 'rp-dashboard-list', url: "rp-dashboard-list", text: 'Quản lí dashboard', p: p.MANAGE},
    {parent: 'root', id: 'rp-helps', url: "common-docs", params: {folder: 'report', file: 'readme'}, text: 'Help', p: p.VIEW},
    // {parent: 'root', id: 'pu-setting', url: "#", text: 'Cài đặt', p: p.MANAGE, children: [
    //         {text: 'Định mức tồn kho', id: 'pu-setting-limit', url: 'pu-get', params: {folder: 'settings', file: 'limit'}},
    //     ]
    // },
])

module.exports = root;