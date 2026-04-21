const core = require('template-core'), 
    path = require('path'),
    NavigationBuilder = core.NavigationBuilder,
    RouteBuilder = core.RouteBuilder;

const p = require('./auth');
const root = {
    id: 'oem',
    icon: 'fa fa-shopping-cart',
    prefix: "/admin/oem",
    name: 'Mua hàng OEM',
    permissions: p,
    startpage: 'oem-startpage',
    router: core.Router(),
    models: [
        'oem.bom',
        'oem.report01',
        'oem.report02',
        'oem.packing-list',
        'oem.packing-list.po-line',
        'oem.order',
        'oem.order.map',
        'pu.source.oem',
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
const worker = require('./worker');
root.init = function(app){
    worker.listen(app.db);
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
        let reports = await Report.search([['group_label', '=', 'OEM']], {orderBy: 'display_index DESC'});
        let pages = nav.pages.concat(reports.map(r => {
            return {
                parent: 'oem-report', text: r.name, id: 'oem-report' + r.id, url: 'oem-get', params: {folder: 'report', file: 'view', id: r.id}
            }
        }))
        res.locals.moduleNavigations = nav.build_pages(pages, req);
    } catch (error) {
        req.core && req.core.logger && req.core.logger.warn({err: error.message, module: 'oem'}, 'nav pages load failed');
    }
    res.locals.moduleName = root.name;
    next();    
});

const controller = require('./controller');
rt.get('oem-startpage', '/', controller.startpage);
rt.get('oem-orders', '/orders', controller.orders);
rt.get('oem-orders-form', '/order', controller.order_form);

rt.get('oem-from-sale', '/source/sale', controller.source_sale);
rt.get('oem-product', '/product', controller.product);
rt.get('oem-import', '/import', controller.import);

rt.get('oem-returns', '/return/orders', controller.orders_return);
rt.get('oem-return-form', '/return/order', controller.order_return_form);

const fs = require('fs');
rt.get('oem-get', '/:folder/:file', function(req, res, next){
    try {
        req.required('oem_manage', 'oem_' + req.params.folder, `oem_${req.params.folder}_${req.params.file}`);
        let file = path.join(__dirname, 'views', req.params.folder, req.params.file + '.pug');
        if (!fs.existsSync(file)){
            var e = new Error('Not Found');
            e.code = 404;
            throw e;
        }
        res.render(`oem:${req.params.folder}/${req.params.file}`);
    } catch (error) {
        next(error);
    }
});

rt.build(root.router);
nav.register([
    {parent: 'root', id: 'oem-orders', url: "oem-orders", text: 'Đơn mua', p: p.VIEW_ORDER},
    {parent: 'root', id: 'oem-packing-list', url: "oem-get", text: 'Nhập hàng về', p: p.VIEW_ORDER, params: {folder: 'packing-list', file: 'list'}},
    {parent: 'root', id: 'pu-returns', url: "pu-returns", text: 'Trả hàng', p: p.VIEW_ORDER},
    {parent: 'root', id: 'pu-liability', url: "pu-get", params: {folder: 'liabilities', file: 'list'}, text: 'Công nợ', p: p.VIEW_ORDER},
    {parent: 'root', id: 'oem-report', url: "#", text: 'Báo cáo', children: []},
    {parent: 'root', id: 'oem-setting', url: "#", text: 'Cài đặt', p: p.MANAGE, 
        children: [
            {text: 'Định mức vật tư', id: 'oem-setting-bom', url: 'oem-get', params: {folder: 'settings', file: 'bill-of-materials'}},
        ]
    },
])

module.exports = root;