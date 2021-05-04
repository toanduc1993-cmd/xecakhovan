const core = require('template-core'), 
    NavigationBuilder = core.NavigationBuilder,
    RouteBuilder = core.RouteBuilder;

const p = require('./auth');
var root = {
    id: 'sale',
    prefix: "/admin/sale",
    name: 'Bán hàng',
    permissions: p,
    startpage: 'sale-startpage',
    router: core.Router(),
    models: [
        'sale.order',
        'sale.order.line',
        'sale.order.history',
    ]
};
root.install = async function(db){
    const Setting = db.getModel('res.setting');
    const Enum = db.getModel('res.enum');
    const enums = [
        {id: 'sale.order.seq',name: 'Đơn hàng',module: 'sale',category: Enum.categories.SEQUENCE,evalue: 'sale.order.seq',description: ""},
    ]
    const settings = [
        //{id: 'kiotviet.api.retailer', name: 'Retailer', description: '', category: 'kiotviet.api', module: 'wh',datatype:'string', _value: ' '},
    ]
    for(let setting of settings){
        await Setting.write(setting, {write_only: true});
    }
    for(let e of enums){
        await Enum.write(e, {write_only: true});
    }
}
/**
 * TODO: navigation are currently shared among all instances
 */
var nav = new NavigationBuilder();
var rt = new RouteBuilder(root.prefix);
root.router.use(core.auth.authenticated);
root.router.use(function(req, res, next){
    res.locals.moduleNavigations = nav.build(req);
    res.locals.moduleName = root.name;
    next();    
})

const controller = require('./controller');
rt.get('sale-startpage', '/', controller.startpage);
rt.get('sale-orders', '/orders', controller.orders);
rt.get('sale-orders-form', '/order', controller.order_form);


const fs = require('fs');
rt.get('tp-get', '/:folder/:file', function(req, res, next){
    try {
        req.required('sale_manage', 'sale_' + req.params.folder, `sale_${req.params.folder}_${req.params.file}`);
        let file = path.join(__dirname, 'views', req.params.folder, req.params.file + '.pug');
        if (!fs.existsSync(file)){
            var e = new Error('Not Found');
            e.code = 404;
            throw e;
        }
        res.render(`sale:${req.params.folder}/${req.params.file}`);
    } catch (error) {
        next(error);
    }
});

rt.build(root.router);
nav.register([
    {parent: 'root', id: 'sale-orders', url: "sale-orders", text: 'Đơn hàng', p: p.VIEW},
    {parent: 'root', id: 'sale-report', url: "#", text: 'Báo cáo', p: p.VIEW, children: [
            // {text: 'Nhân viên vận chuyển', id: 'tp-report-shipper', url: 'tp-get', params: {folder: 'report', file: 'shipper'}, p: p.REPORT_SHIPPER},
        ]
    },
    {parent: 'root', id: 'sale-setting', url: "#", text: 'Cài đặt', p: p.INV_INBOUND, children: [
            // {text: 'Xe', id: 'tp-setting-vehicle', url: 'tp-get', params: {folder: 'settings', file: 'vehicles'}},
            // {text: 'Lái Xe', id: 'tp-setting-driver', url: 'tp-get', params: {folder: 'settings', file: 'drivers'}},
        ]
    },
])

module.exports = root;