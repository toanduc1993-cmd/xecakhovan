const core = require('template-core'), 
    NavigationBuilder = core.NavigationBuilder,
    RouteBuilder = core.RouteBuilder;

const p = require('./auth');
var root = {
    id: 'btcombo',
    icon: 'fa fa-store-alt ',
    prefix: "/admin/btcombo",
    name: 'BTcom Combo',
    permissions: p,
    startpage: 'btc-list',
    router: core.Router(),
    models: [
        'btc.product',
        'btc.order',
        'btc.order.line',
        'btc.region',
        'btc.region.user',
        'btc.pos',
    ]
};
root.install = async function(db){
    const Setting = db.getModel('res.setting');
    const Enum = db.getModel('res.enum');
    const enums = [
        {id: 'btc.order.seq',name: 'Mã Btcom Combo Order',module: 'btcombo',category: Enum.categories.SEQUENCE,evalue: 'btc.order',description: ""},
    ]
    const settings = [
        {id: 'btc.pos.role', name: 'Vai trò gắn cho user khi tạo điểm bán', description: '', category: 'btc', module: 'btc',datatype:'number', _value: '0'},
    ]
    for(let setting of settings){
        await Setting.write(setting, {write_only: true});
    }
    for(let e of enums){
        await Enum.write(e, {write_only: true});
    }
}
root.init = function(app){
    root.install(app.db);
    const system = require('../system');
    system.add_dashboard_app({url: 'btc-form', text: 'Tạo đơn combo', icon: 'fa fa-cart-plus', auth: p.CREATE_ORDER});
}
/**
 * TODO: navigation are currently shared among all instances
 */
var nav = new NavigationBuilder();
var rt = new RouteBuilder(root.prefix);
root.router.use(core.auth.authenticated);
root.router.use(async function(req, res, next){
    //load dynamic menu
    try {
        const Report = req.db.getModel('rp.basic');
        let reports = await Report.search([['group_label', '=', 'BTCOMBO']], {orderBy: 'display_index DESC'});
        let pages = nav.pages.concat(reports.map(r => {
            return {
                parent: 'btc-report', text: r.name, id: 'btc-report' + r.id, url: 'btc-report', params: {id: r.id}
            }
        }))
        res.locals.moduleNavigations = nav.build_pages(pages, req);
    } catch (error) {
        req.core.logger.warn({err: error.message, module: 'btcombo'}, 'nav pages load failed');
    }
    res.locals.moduleName = root.name;
    next();    
});

function get(opts) {
    return function (req, res, next) {
        try {
            req.required(...opts.auth);
            let view;
            if (opts.folder === undefined || opts.folder == '.'){
                view = opts.file;
            }else{
                view = `${opts.folder}/${opts.file}`;
            }
            res.render(`btcombo:${view}`, Object.assign({
                recordId: req.query.id
            }, req.params));
        } catch (error) {
            next(error);
        }
    }
}

const controller = require('./controller');
rt.get('btc-list', '/', get({file: 'orders', auth: [p.VIEW]}));
rt.get('btc-form', '/order', get({file: 'form', auth: [p.VIEW]}));
rt.get('btc-region', '/regions', get({file: 'regions', auth: [p.MANAGE]}));
rt.get('btc-region-user', '/region-users', get({file: 'region-users', auth: [p.MANAGE]}));
rt.get('btc-pos', '/pos', get({file: 'pos', auth: [p.MANAGE]}));
rt.get('btc-product', '/product', get({file: 'product', auth: [p.MANAGE]}));
rt.get('btc-report', '/report', get({folder: 'report', file: 'view', auth: [p.VIEW]}));
rt.get('btc-import', '/import', controller.import);

rt.build(root.router);
nav.register([
    {parent: 'root', id: 'btc-list', url: "btc-list", text: 'Đơn hàng', p: p.VIEW},
    {parent: 'root', id: 'btc-report', url: "#", text: 'Báo cáo', children: []},
    {parent: 'root', id: 'btc-setting', url: "#", text: 'Cài đặt', p: p.MANAGE, 
        children: [
            {id: 'btc-regions', url: "btc-region", text: 'Tỉnh', p: p.MANAGE},
            {id: 'btc-pos', url: "btc-pos", text: 'Điểm bán', p: p.MANAGE},
            {id: 'btc-product', url: "btc-product", text: 'Sản phẩm', p: p.MANAGE},
        ]
    },
])

module.exports = root;