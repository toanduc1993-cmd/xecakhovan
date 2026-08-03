const core = require('template-core'), 
    NavigationBuilder = core.NavigationBuilder,
    RouteBuilder = core.RouteBuilder;

const p = require('./auth');
var root = {
    id: 'warehouse',
    icon: 'fa fa-warehouse',
    prefix: "/admin/warehouse",
    name: 'Warehouse',
    permissions: p,
    startpage: 'wh-startpage',
    router: core.Router(),
    models: ['wh.warehouse', 'wh.storer', 'wh.location', 
        'wh.customer',
        'wh.inventory',
        'wh.inventory.line',
        'wh.warehouse.user',
        'wh.invt.history',
        'wh.report',
        'wh.storer.user',
        'wh.3rd_product',
        'wh.barcode',
        'wh.inventory.buyer',
        'wh.inventory.line.out',
        'wh.inventory.carrier',
        'wh.report.001',
        'wh.report.002',
        'wh.report.003',
        'combo.order',
        'combo.order.line',
        'combo.inventory.line',
        'wh.cost.config',
    ]
};
root.install = async function(db){
    const Setting = db.getModel('res.setting');
    const settings = [
        {id: 'btcom.v3.owner', name: 'Chủ hàng', description: '', category: 'btcom.v3', module: 'wh',datatype:'string', _value: '0'},
    ]
    for(let setting of settings){
        await Setting.write(setting, {write_only: true});
    }
    const Enum = db.getModel('res.enum');
    const enums = [
        {id: 'wh.customer.seq',name: 'Mã khách hàng',module: 'warehouse',category: Enum.categories.SEQUENCE,evalue: 'wh.customer',description: ""},
        {id: 'misa.inventory',name: 'MISA',module: 'warehouse',category: Enum.categories.PRINTABLE,evalue: 'misa.inventory',description: ""},
        {id: 'misa.ship',name: 'MISA - Xuất kho',module: 'warehouse',category: Enum.categories.PRINTABLE,evalue: 'misa.ship',description: ""},
        {id: 'misa.receive',name: 'MISA - Nhập kho',module: 'warehouse',category: Enum.categories.PRINTABLE,evalue: 'misa.receive',description: ""},
        {id: 'inv.print',name: 'Mẫu in kho',module: 'warehouse',category: Enum.categories.PRINTABLE,evalue: 'inv.print',description: ""},
    ]
    for(let e of enums){
        await Enum.write(e, {write_only: true});
    }
}
const worker = require('./worker');
root.init = function(app){
    worker.listen(app.db);
    root.install(app.db);
}
/**
 * TODO: navigation are currently shared among all instances
 */
var nav = new NavigationBuilder();
var rt = new RouteBuilder(root.prefix);

//- Public demo dashboard (BỎ AUTH — chỉ để review UI với dữ liệu mẫu).
//- Đặt TRƯỚC middleware authenticated để bypass. Chỉ render pug + inject demo data,
//- không có endpoint API kèm nên không lộ data thật.
//- TODO: gỡ khi kết thúc pha review UI.
const {demoInstockDashboard} = require('./models/wh.report');
root.router.get('/report/instock-dashboard-public', function(req, res, next){
    try {
        res.locals.user = {name: 'DEMO', avatar: '/themes/metronic/media/users/blank.png'};
        res.locals.moduleName = 'Warehouse — Demo';
        res.locals.moduleNavigations = [];
        res.locals.homeUrl = '';
        res.locals.demo_data_json = JSON.stringify(demoInstockDashboard());
        res.render('warehouse:report/instock_dashboard');
    } catch (err) { next(err); }
});

root.router.use(core.auth.authenticated);
root.router.use(function(req, res, next){
    res.locals.moduleNavigations = nav.build(req);
    res.locals.moduleName = root.name;
    res.locals.homeUrl = 'wh-startpage';
    next();    
})

const controller = require('./controller');
rt.get('wh-startpage', '/', controller.startpage);
rt.get('wh-warehouse', '/warehouse', controller.warehouse);
rt.get('wh-location', '/location', controller.location);
rt.get('wh-storer', '/storer', controller.storer);
rt.get('wh-setting', '/settings', controller.setting);
rt.get('wh-customers', '/customers', controller.customers);
rt.get('wh-import', '/import', controller.import);
rt.get('wh-find-place', '/place/find', controller.find_place);

const inventory = require('./inventory');
rt.get('wh-inv', '/inventory/:operation', inventory.list);
rt.get('wh-inv-form', '/inventory/:operation/form', inventory.form);

const report = require('./report');
rt.get('wh-report-xnt', '/report/xnt', report.xnt);
rt.get('wh-report-card', '/report/stock-card', report.stock_card);
rt.get('wh-report-expires', '/report/stock-expires', report.by_expires);
rt.get('wh-report-location', '/report/stock-location', report.by_location);
rt.get('wh-report-expiring', '/report/expiring', report.expiring);
rt.get('wh-report-instock-po', '/report/instock-po', report.instock_po);
rt.get('wh-report-instock-list', '/report/instock-list', report.instock_list);
rt.get('wh-report-instock-dashboard', '/report/instock-dashboard', report.instock_dashboard);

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
            res.render(`${root.id}:${view}`, Object.assign({}, req.params));
        } catch (error) {
            next(error);
        }
    }
}
rt.get('wh-report-xnt-1', '/report/xnt-1', get({folder: 'report', file: 'nxt_1', auth: [p.REPORT_XNT]}));
rt.get('wh-inventory-check', '/inventory-check', get({folder:"inventories", file: 'inventory_check', auth: [p.VIEW]}));
rt.get('combo-orders', '/combo-orders', get({folder: 'combo', file: 'list', auth: [p.COMBO_VIEW]}));
rt.get('combo-order-form', '/combo-order', get({folder: 'combo', file: 'form', auth: [p.COMBO_VIEW]}));
rt.get('wh-report-combo-batch', '/report/combo-batch', get({folder: 'report', file: 'combo_batches', auth: [p.REPORT_CARD]}));
rt.get('wh-report-combo', '/report/combo', get({folder: 'report', file: 'combo_instock', auth: [p.REPORT_CARD]}));
rt.build(root.router);
nav.register([
    {parent: 'root', id: 'wh-inbound', url: "#", text: 'Nhập Kho', p: p.INV_INBOUND, children: [
        {text: 'Nhập kho', id: 'wh-inv-in', url: 'wh-inv', params: {operation: 'receive'}}
    ]},
    {parent: 'root', id: 'wh-outbound', url: "#", text: 'Xuất Kho', p: p.INV_OUTBOUND, children: [
        {text: 'Xuất kho', id: 'wh-inv-out', url: 'wh-inv', params: {operation: 'ship'}},
        {text: 'Điều chuyển nội bộ', id: 'wh-inv-internal', url: 'wh-inv', params: {operation: 'internal'}, p: p.INV_INTERNAL_SHIP},
    ]},
    {parent: 'root', id: 'wh-report', url: "#", text: 'Báo cáo', children: [
        {text: 'Nhập xuất tồn (Chuẩn)', id: 'wh-report-xnt', url: 'wh-report-xnt', p: p.REPORT_XNT},
        {text: 'Thẻ kho', id: 'wh-report-card', url: 'wh-report-card', p: p.REPORT_CARD},
        {text: 'Lô date', id: 'wh-report-expires', url: 'wh-report-expires', p: p.REPORT_CARD},
        {text: 'Vị trí', id: 'wh-report-location', url: 'wh-report-location', p: p.REPORT_CARD},
        {text: 'Combo - Lô date', id: 'wh-report-combo-batch', url: 'wh-report-combo-batch', p: p.REPORT_CARD},
        {text: 'Combo - Tồn kho', id: 'wh-report-combo', url: 'wh-report-combo', p: p.REPORT_CARD},
        {text: 'Hàng cận date', id: 'wh-report-expiring', url: 'wh-report-expiring', p: p.REPORT_CARD},
        {text: 'Nhập xuất tồn (không đổi chủ hàng)', id: 'wh-report-xnt-1', url: 'wh-report-xnt-1', p: p.REPORT_XNT},
        {text: 'Tồn kho theo giá trị (giá PO)', id: 'wh-report-instock-po', url: 'wh-report-instock-po', p: p.REPORT_XNT},
        {text: 'Tồn kho theo giá trị (giá niêm yết)', id: 'wh-report-instock-list', url: 'wh-report-instock-list', p: p.REPORT_XNT},
        {text: 'Dashboard tồn kho', id: 'wh-report-instock-dashboard', url: 'wh-report-instock-dashboard', p: p.REPORT_XNT},
    ]},
    {parent: 'root', id: 'wh-combo', url: 'combo-orders', text: 'Combo', p: p.COMBO_VIEW},
    {parent: 'root', id: 'wh-customers', url: 'wh-customers', text: 'Khách hàng', p: p.MANAGE},
    {parent: 'root', id: 'wh-inventory-check', url: 'wh-inventory-check', text: 'Kiểm kho', p: p.VIEW},
    {parent: 'root', id: 'wh-settings', url: '#', text: 'Cấu hình', p: p.MANAGE, children: [
        {text: 'Kho', url:'wh-warehouse', id: 'wh-setting-warehouse'},
        {text: 'Vị trí kho', url:'wh-location', id: 'wh-setting-location'},
        {text: 'Chủ hàng', url:'wh-storer', id: 'wh-setting-storer'},
        {text: 'Sản phẩm', url:'product-list', id: 'wh-setting-product'},
        {text: 'Cài đặt', url:'wh-setting', id: 'wh-setting-general'},
    ]},
    {parent: 'root', id: 'inv-helps', url: "common-docs", params: {folder: 'warehouse', file: 'readme'}, text: 'Help', p: p.VIEW},
])

module.exports = root;