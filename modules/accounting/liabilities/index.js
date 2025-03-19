const core = require('template-core'), 
    NavigationBuilder = core.NavigationBuilder,
    RouteBuilder = core.RouteBuilder;

const p = require('./auth');
var root = {
    id: 'accounting-liabilities',
    //icon: 'fa fa-store',
    prefix: "/accounting/liabilities",
    name: 'Công nợ',
    permissions: p,
    startpage: 'lia-customers',
    router: core.Router(),
    models: [
        'lia.so.status',
        'lia.bank.account',
        'lia.customer.payment',
        'lia.customer.payment_detail',
        'lia.liabilities',
        'lia.customer',
        'lia.supplier.payment',
        'lia.supplier.payment_detail',
        'lia.supplier.liabilities',
        'lia.supplier',
        'lia.report.gt',
        'lia.report.002',
        'lia.report.btcom',
        'lia.report.003',
    ]
};
root.install = async function(db){
    const Setting = db.getModel('res.setting');
    const Enum = db.getModel('res.enum');
    const enums = [
        {id: 'lia.customer.payment.seq',name: 'Phiếu thanh toán cho KH', module: 'accounting',category: Enum.categories.SEQUENCE,evalue: 'lia.customer.payment',description: ""},
        {id: 'lia.supplier.payment.seq',name: 'Phiếu thanh toán cho NCC', module: 'accounting',category: Enum.categories.SEQUENCE,evalue: 'lia.supplier.payment',description: ""},
    ]
    const settings = [
        //{id: 'sale.default_vat', name: 'VAT mặc định (%)', description: '', category: 'sale.default', module: 'sale',datatype:'number', _value: '10'},
    ]
    for(let setting of settings){
        await Setting.write(setting, {write_only: true});
    }
    for(let e of enums){
        await Enum.write(e, {write_only: true});
    }

    const Status = db.getModel('lia.so.status');
    const status = [
        {id: 50, accountable: true},
        {id: 60, accountable: true},
        {id: 61, accountable: true},
    ]
    for(let item of status){
        await Status.write(item);
    }
}
//const worker = require('./worker');
root.init = function(app){
    //worker.listen(app.db);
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
    res.locals.homeUrl = 'lia-customers';
    next();    
})

const controller = require('./controller');
rt.get('lia-startpage', '/', controller.startpage);
rt.get('lia-customers', '/customers', controller.customers);
rt.get('lia-payments', '/payments', controller.payments);

rt.get('lia-import', '/import', controller.import);
const fs = require('fs');
rt.get('lia-get', '/:folder/:file', function(req, res, next){
    try {
        req.required('lia_manage', 'lia_' + req.params.folder, `lia_${req.params.folder}_${req.params.file}`);
        let file = path.join(__dirname, 'views', req.params.folder, req.params.file + '.pug');
        if (!fs.existsSync(file)){
            var e = new Error('Not Found');
            e.code = 404;
            throw e;
        }
        res.render(`accounting/liabilities:${req.params.folder}/${req.params.file}`);
    } catch (error) {
        next(error);
    }
});

rt.build(root.router);
nav.register([
    {parent: 'root', id: 'lia-1', url: "#", text: 'Khách hàng', p: p.VIEW, children: [
        {id: 'lia-customers', url: "lia-customers", text: 'Khách hàng còn nợ', p: p.VIEW},
        {id: 'lia-payments', url: "lia-payments", text: 'Phiếu thanh toán', p: p.PAYMENT},
    ]},
    {parent: 'root', id: 'lia-2', url: "#", text: 'Nhà cung cấp', p: p.VIEW, children: [
        {id: 'lia-customers', url: "lia-get", params: {folder: 'supplier', file: 'list'}, text: 'Danh sách nợ', p: p.VIEW},
        {id: 'lia-customers', url: "lia-get", params: {folder: 'supplier', file: 'payments'}, text: 'Phiếu thanh toán', p: p.PAYMENT},
    ]},
    {parent: 'root', id: 'lia-3', url: "#", text: 'Settings', p: p.MANAGE, children: [
        {id: 'lia-banks', url: "lia-get", params: {folder: 'settings', file: 'bank_account'}, text: 'Tài khoản ngân hàng', p: p.MANAGE},
    ]},
    // {parent: 'root', id: 'sale-setting', url: "#", text: 'Cài đặt', p: p.MANAGE, children: [
    //         // {text: 'Lái Xe', id: 'tp-setting-driver', url: 'tp-get', params: {folder: 'settings', file: 'drivers'}},
    //     ]
    // },
])

module.exports = root;