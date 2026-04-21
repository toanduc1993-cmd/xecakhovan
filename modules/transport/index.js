const core = require('template-core'), 
    NavigationBuilder = core.NavigationBuilder,
    RouteBuilder = core.RouteBuilder;
const path = require('path');
const p = require('./auth');
const root = {
    id: 'transport',
    icon: 'fa fa-truck',
    prefix: "/admin/transport",
    name: 'Vận chuyển',
    permissions: p,
    startpage: 'tp-orders',
    router: core.Router(),
    models: [
        'tp.carrier',
        'tp.order', 
        'tp.vehicle', 'tp.driver', 'tp.trip', 'tp.order.history',
        'tp.order.line',
        'tp.trip.line',
        'tp.order.wh',
        'tp.inventory',
        'tp.report',
        'tp.notification',
    ]
};
root.install = async function(db){
    const Setting = db.getModel('res.setting');
    const Enum = db.getModel('res.enum');
    const enums = [
        {id: 'tp.order.seq',name: 'Vận đơn',module: 'transport',category: Enum.categories.SEQUENCE,evalue: 'tp.order.seq',description: ""},
        {id: 'tp.vehicle.truck',name: 'Xe tải', module: 'transport', category: 'tp.vehicle', evalue: 'tp.vehicle.truck', description: ""},
        {id: 'tp.vehicle.bike',name: 'Xe máy', module: 'transport', category: 'tp.vehicle', evalue: 'tp.vehicle.bike', description: ""},
        {id: 'tp.printable.trip', name: 'Chuyến vận đơn', module: 'transport', category: Enum.categories.PRINTABLE, evalue: 'tp.trip', description: "Danh mục in chuyến"},
    ]
    const settings = []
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
root.nav = nav;
root.build_menu = async function(req){
    //load dynamic menu
    try {
        const Report = req.db.getModel('rp.basic');
        let reports = await Report.search([['group_label', '=', 'Vận đơn']], {orderBy: 'display_index DESC'});
        let pages = nav.pages.concat(reports.map(r => {
            return {
                parent: 'tp-report', text: r.name, id: 'tp-report-' + r.id, url: 'rp-get', params: {
                    folder: 'basic', 
                    file: 'form', 
                    id: r.id,
                    module: root.id,
                }, p: p.VIEW
            }
        }));
        return nav.build_pages(pages, req);
    } catch (error) {
        req.core && req.core.logger && req.core.logger.warn({err: error.message, module: 'transport'}, 'nav report pages load failed');
    }
}
root.router.use(core.auth.authenticated);
root.router.use(async function(req, res, next){
    res.locals.moduleNavigations = await root.build_menu(req);
    res.locals.moduleName = root.name;
    next();    
})

const controller = require('./controller');
rt.get('tp-startpage', '/', controller.startpage);
rt.get('tp-orders', '/orders', controller.orders);
rt.get('tp-orders-form', '/order', controller.order_form);

const trip = require('./trip');
rt.get('tp-trip-form', '/trip/form', trip.form);

const fs = require('fs');
rt.get('tp-get', '/:folder/:file', function(req, res, next){
    try {
        req.required('tp_manage', 'tp_' + req.params.folder, `tp_${req.params.folder}_${req.params.file}`);
        let file = path.join(__dirname, 'views', req.params.folder, req.params.file + '.pug');
        if (!fs.existsSync(file)){
            var e = new Error('Not Found');
            e.code = 404;
            throw e;
        }
        res.render(`transport:${req.params.folder}/${req.params.file}`);
    } catch (error) {
        next(error);
    }
});

rt.build(root.router);
nav.register([
    {parent: 'root', id: 'tp-orders', url: "tp-orders", text: 'Vận đơn', p: p.VIEW},
    {parent: 'root', id: 'tp-trips', url: "tp-get", params: {folder: 'trip', file: 'view'}, text: 'Chuyến', p: p.TRIP_VIEW},
    {parent: 'root', id: 'tp-report', url: "#", text: 'Báo cáo', p: p.VIEW, children: [
            {text: 'Nhân viên vận chuyển', id: 'tp-report-shipper', url: 'tp-get', params: {folder: 'report', file: 'shipper'}, p: p.REPORT_SHIPPER},
        ]
    },
    {parent: 'root', id: 'tp-setting', url: "#", text: 'Cài đặt', p: p.INV_INBOUND, children: [
            {text: 'Xe', id: 'tp-setting-vehicle', url: 'tp-get', params: {folder: 'settings', file: 'vehicles'}},
            {text: 'Lái Xe', id: 'tp-setting-driver', url: 'tp-get', params: {folder: 'settings', file: 'drivers'}},
            {text: 'Thông báo', id: 'tp-setting-noti', url: 'tp-get', params: {folder: 'settings', file: 'notifications'}},
            {text: 'Đơn vị vận chuyển', id: 'tp-setting-carrier', url: 'tp-get', params: {folder: 'settings', file: 'carriers'}},
        ]
    },
    {parent: 'root', id: 'tp-helps', url: "common-docs", params: {folder: 'transport', file: 'readme'}, text: 'Help'},
])
const worker = require('./worker');
root.init = function(app){
    worker.listen(app.db);
    root.install(app.db);
}
module.exports = root;