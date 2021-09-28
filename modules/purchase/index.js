const core = require('template-core'), 
    NavigationBuilder = core.NavigationBuilder,
    RouteBuilder = core.RouteBuilder;

const p = require('./auth');
var root = {
    id: 'purchase',
    icon: 'fa fa-shopping-cart',
    prefix: "/admin/purchase",
    name: 'Mua hàng',
    permissions: p,
    startpage: 'pu-startpage',
    router: core.Router(),
    models: [
        'pu.order',
        'pu.order.line',
        'pu.so.status',
        'pu.source',
        'pu.status',
        'pu.order.inventory',
        'pu.tp.order',
        'pu.inventory.limit',
        'pu.spendable',
        'pu.order.return',
        'pu.order.return.line',
        'pu.order.return.fee',
        'pu.order.return.inventory',
        'pu.order.return.tp.order',
        'pu.liability',
        'pu.liability.line',
        'pu.source.sale',
    ]
};
root.install = async function(db){
    const Setting = db.getModel('res.setting');
    const Enum = db.getModel('res.enum');
    const enums = [
        {id: 'pu.order.seq',name: 'Đơn mua',module: 'pu',category: Enum.categories.SEQUENCE,evalue: 'pu.order',description: ""},
        {id: 'pu.order.print',name: 'Đơn mua',module: 'pu',category: Enum.categories.PRINTABLE,evalue: 'pu.order',description: ""},
        {id: 'pu.order.return.seq',name: '[Mua]Trả hàng',module: 'pu',category: Enum.categories.SEQUENCE,evalue: 'pu.order.return.seq',description: ""},
        {id: 'pu.order.return.fee.1',name: '[Mua]Trả hàng - thu khác',module: 'pu', category: 'pu.order.return.fee', evalue: 'TH-TK00001', description: ""},
        {id: 'pu.order.return.fee.2',name: '[Mua]Trả hàng - chi khác',module: 'pu', category: 'pu.order.return.fee', evalue: 'TH-CK00001', description: ""},
        {id: 'pu.order.return.print',name: '[Trả hàng] In phiếu trả hàng mua',module: 'pu',category: Enum.categories.PRINTABLE,evalue: 'pu.order.return',description: ""},
        {id: 'pu.order.return.print.1',name: '[Trả hàng][BTCOM] In phiếu trả hàng mua',module: 'pu',category: Enum.categories.PRINTABLE,evalue: 'pu.order.return.1',description: ""},
        {id: 'pu.order.return.print.2',name: '[Trả hàng][MROVPP] In phiếu trả hàng mua',module: 'pu',category: Enum.categories.PRINTABLE,evalue: 'pu.order.return.2',description: ""},
        {id: 'pu.order.return.print.33',name: '[Trả hàng][DC Liberico] In phiếu trả hàng mua',module: 'pu',category: Enum.categories.PRINTABLE,evalue: 'pu.order.return.33',description: ""},
        {id: 'pu.order.return.print.34',name: '[Trả hàng][MROTOOL] In phiếu trả hàng mua',module: 'pu',category: Enum.categories.PRINTABLE,evalue: 'pu.order.return.34',description: ""},
        {id: 'pu.order.return.print.35',name: '[Trả hàng][MRO IZANA] In phiếu trả hàng mua',module: 'pu',category: Enum.categories.PRINTABLE,evalue: 'pu.order.return.35',description: ""},
    ]
    const settings = [
        {id: 'pu.default_vat', name: 'VAT mặc định (%)', description: '', category: 'pu.default', module: 'pu',datatype:'number', _value: '10'},
    ]
    for(let setting of settings){
        await Setting.write(setting, {write_only: true});
    }
    for(let e of enums){
        await Enum.write(e, {write_only: true});
    }

    const Status = db.getModel('pu.so.status');
    const status = [
        {id: 10, purchase: true},
        {id: 20, purchase: true},
        {id: 30, purchase: true},
    ]
    const POstatus = db.getModel('pu.status');
    const postatus = [
        {id: 20, purchasing: true},
        {id: 30, purchasing: true},
        {id: 40, purchasing: true},
    ]
    for(let item of status){
        await Status.write(item);
    }
    for(let item of postatus){
        await POstatus.write(item);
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
root.router.use(function(req, res, next){
    res.locals.moduleNavigations = nav.build(req);
    res.locals.moduleName = root.name;
    next();    
})

const controller = require('./controller');
rt.get('pu-startpage', '/', controller.startpage);
rt.get('pu-orders', '/orders', controller.orders);
rt.get('pu-orders-form', '/order', controller.order_form);

rt.get('pu-from-sale', '/source/sale', controller.source_sale);
rt.get('pu-product', '/product', controller.product);
rt.get('pu-import', '/import', controller.import);

rt.get('pu-returns', '/return/orders', controller.orders_return);
rt.get('pu-return-form', '/return/order', controller.order_return_form);

const fs = require('fs');
rt.get('pu-get', '/:folder/:file', function(req, res, next){
    try {
        req.required('pu_manage', 'pu_' + req.params.folder, `pu_${req.params.folder}_${req.params.file}`);
        let file = path.join(__dirname, 'views', req.params.folder, req.params.file + '.pug');
        if (!fs.existsSync(file)){
            var e = new Error('Not Found');
            e.code = 404;
            throw e;
        }
        res.render(`purchase:${req.params.folder}/${req.params.file}`);
    } catch (error) {
        next(error);
    }
});

rt.build(root.router);
nav.register([
    {parent: 'root', id: 'pu-orders', url: "pu-orders", text: 'Đơn mua', p: p.VIEW_ORDER},
    {parent: 'root', id: 'pu-product-fo', url: "pu-from-sale", text: 'Hàng cần gom', p: p.VIEW_ORDER},
    {parent: 'root', id: 'pu-product-info', url: "pu-product", text: 'Tra cứu SP', p: p.VIEW_ORDER},
    {parent: 'root', id: 'pu-returns', url: "pu-returns", text: 'Trả hàng', p: p.VIEW_ORDER},
    {parent: 'root', id: 'pu-liability', url: "pu-get", params: {folder: 'liabilities', file: 'list'}, text: 'Công nợ', p: p.VIEW_ORDER},
    {parent: 'root', id: 'pu-report', url: "#", text: 'Báo cáo', p: p.VIEW_ORDER, children: [
            // {text: 'Nhân viên vận chuyển', id: 'tp-report-shipper', url: 'tp-get', params: {folder: 'report', file: 'shipper'}, p: p.REPORT_SHIPPER},
        ]
    },
    {parent: 'root', id: 'pu-setting', url: "#", text: 'Cài đặt', p: p.MANAGE, children: [
            {text: 'Định mức tồn kho', id: 'pu-setting-limit', url: 'pu-get', params: {folder: 'settings', file: 'limit'}},
            // {text: 'Lái Xe', id: 'tp-setting-driver', url: 'tp-get', params: {folder: 'settings', file: 'drivers'}},
        ]
    },
])

module.exports = root;