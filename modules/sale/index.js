const core = require('template-core'), 
    path = require('path'),
    NavigationBuilder = core.NavigationBuilder,
    RouteBuilder = core.RouteBuilder;

const p = require('./auth');
const root = {
    id: 'sale',
    icon: 'fa fa-store',
    prefix: "/admin/sale",
    name: 'Bán hàng',
    permissions: p,
    startpage: 'sale-startpage',
    router: core.Router(),
    nav: new NavigationBuilder(),
    models: [
        'sale.price',
        'sale.price.item',
        'sale.price.tier',
        'sale.price.tier.item',
        'sale.price.storer',
        'sale.order',
        'sale.order.line',
        'sale.order.history',
        'sale.quotation',
        'sale.quotation.line',
        'sale.order.quotation',
        'sale.order.inventory',
        'sale.tp.order',
        'sale.order.parent',
        'sale.receivable',
        'sale.order.return',
        'sale.order.return.line',
        'sale.order.return.fee',
        'sale.order.return.inventory',
        'sale.order.return.tp.order',
        'sale.liability',
        'sale.liability.line',
        'sale.promo',
        'sale.promo.customer',
        'sale.customer.group',
        'sale.customer.group.member',
        'sale.promo.customer.group',
        'sale.gt.report',
        'sale.gt.report.mv',
        'sale.storer.bankaccount',
        'sale.mro.report',
        'sale.order.invoice',
        'sale.report.combo',
    ]
};
root.install = async function(db){
    const Setting = db.getModel('res.setting');
    const Enum = db.getModel('res.enum');
    const enums = [
        {id: 'sale.order.seq',name: 'Đơn hàng',module: 'sale',category: Enum.categories.SEQUENCE,evalue: 'sale.order.seq',description: ""},
        {id: 'sale.order.print',name: 'Đơn hàng',module: 'sale',category: Enum.categories.PRINTABLE,evalue: 'sale.order',description: ""},
        {id: 'sale.order.print-misa',name: 'Mẫu MISA',module: 'sale',category: Enum.categories.PRINTABLE,evalue: 'sale.order.misa',description: "Các mẫu in cho misa"},
        {id: 'sale.quotation.seq',name: 'Báo giá',module: 'sale',category: Enum.categories.SEQUENCE,evalue: 'sale.quotation.seq',description: ""},
        {id: 'sale.quotation.print',name: 'Báo giá',module: 'sale',category: Enum.categories.PRINTABLE,evalue: 'sale.quotation',description: ""},
        {id: 'sale.receivables.01',name: 'Phí vận chuyển',module: 'sale',category: 'sale.receivables',evalue: 'THK00001',description: ""},
        {id: 'sale.receivables.02',name: 'Thu Khác',module: 'sale',category: 'sale.receivables',evalue: 'THK00002',description: ""},
        {id: 'sale.order.return.seq',name: 'Trả hàng',module: 'sale',category: Enum.categories.SEQUENCE,evalue: 'sale.order.return.seq',description: ""},
        {id: 'sale.order.return.fee.1',name: 'Trả hàng - thu khác',module: 'sale', category: 'sale.order.return.fee', evalue: 'TH-TK00001', description: ""},
        {id: 'sale.order.return.fee.2',name: 'Trả hàng - chi khác',module: 'sale', category: 'sale.order.return.fee', evalue: 'TH-CK00001', description: ""},
        {id: 'sale.order.return.print',name: 'Trả hàng In phiếu trả hàng bán',module: 'sale',category: Enum.categories.PRINTABLE,evalue: 'sale.order.return',description: ""},
        {id: 'sale.liability.seq',name: 'Công nợ',module: 'sale',category: Enum.categories.SEQUENCE,evalue: 'sale.liability',description: ""},

        {id: 'sale.issue-type.0',name: 'Bán',module: 'sale;warehouse',category: 'sale.issue-types',evalue: '0',description: "Mã vụ việc: Bán"},
        {id: 'sale.issue-type.1',name: 'KM',module: 'sale;warehouse',category: 'sale.issue-types',evalue: '1',description: "Mã vụ việc: Khuyến mãi"},
        {id: 'sale.issue-type.2',name: 'Hao hụt',module: 'warehouse',category: 'sale.issue-types',evalue: '2',description: "Mã vụ việc: Hao hụt"},
        {id: 'sale.issue-type.3',name: 'KM',module: 'sale',category: 'sale.issue-types',evalue: '3',description: "Mã vụ việc: Khuyến mãi"},
        {id: 'sale.issue-type.4',name: 'Mẫu',module: 'sale;warehouse',category: 'sale.issue-types',evalue: '4',description: "Mã vụ việc: Mẫu"},
        {id: 'sale.issue-type.5',name: 'Biếu',module: 'sale;warehouse',category: 'sale.issue-types',evalue: '5',description: "Mã vụ việc: Biếu"},
        {id: 'sale.issue-type.6',name: 'Đổi',module: 'sale;warehouse',category: 'sale.issue-types',evalue: '6',description: "Mã vụ việc: Đổi"},
        {id: 'sale.issue-type.7',name: 'Clear',module: 'sale;warehouse',category: 'sale.issue-types',evalue: '7',description: "Mã vụ việc: Clear"},
        {id: 'sale.issue-type.8',name: 'Deal',module: 'sale;warehouse',category: 'sale.issue-types',evalue: '8',description: "Mã vụ việc: Deal"},
    ]
    const settings = [
        {id: 'sale.default_vat', name: 'VAT mặc định (%)', description: '', category: 'sale.default', module: 'sale',datatype:'number', _value: '10'},
        {id: 'sale.api.mro.default_owner', name: 'Chủ hàng SuperMRO mặc định', description: '', category: 'sale.api', module: 'sale',datatype:'number', _value: '1'},
        {id: 'sale.api.mro.default_customer', name: 'Khách hàng SuperMRO mặc định', description: '', category: 'sale.api', module: 'sale',datatype:'number', _value: '1'},
        {id: 'sale.api.mro.skip_orders', name: 'Bỏ qua số lượng đơn hàng', description: '', category: 'sale.api', module: 'sale',datatype:'number', _value: '1'},
        {id: 'sale.api.mro.min-order-id', name: 'SuperMRO Min Order ID', description: 'Bỏ qua các đơn hàng có ID nhỏ hơn hoặc bằng giá trị ngày', category: 'sale.api', module: 'sale',datatype:'number', _value: '0'},
        {id: 'sale.promotion.ignore-status', name: 'Promotion Ignore Status', description: 'Các mã vụ việc không được tính CTKM', category: 'sale.promo', module: 'sale',datatype:'string', _value: '1,3,4,5,6'},
    ]
    for(let setting of settings){
        await Setting.write(setting, {write_only: true});
    }
    for(let e of enums){
        await Enum.write(e, {write_only: true});
    }

    // Đăng ký schedule refresh MV mv_sale_gt_report — 15 phút/lần.
    // Idempotent: chỉ upsert 1 row, không tạo thêm nếu đã tồn tại.
    const Schedule = db.getModel('sys.schedule');
    const mvTaskName = 'Refresh mv_sale_gt_report';
    const existing = await Schedule.first([['name', '=', mvTaskName]]);
    if (!existing){
        await Schedule.write({
            name: mvTaskName,
            task: 'sale/tasks/refresh-gt-report.js',
            repeat: true,
            cron_string: '*/15 * * * *',
            start_date: new Date(),
            status: Schedule.status.READY.id,
        });
    }
}
const worker = require('./worker');
root.init = function(app){
    if (process.env.NODE_APP_INSTANCE === undefined || process.env.NODE_APP_INSTANCE == '0'){
        worker.listen(app.db);
    }
}
/**
 * TODO: navigation are currently shared among all instances
 */

var rt = new RouteBuilder(root.prefix);
root.router.use(core.auth.authenticated);
root.router.use(async function(req, res, next){
    //load dynamic menu
    try {
        const Report = req.db.getModel('rp.basic');
        let reports = await Report.search([['group_label', '=', 'sale.gt']], {orderBy: 'display_index DESC'});
        let pages = root.nav.pages.concat(reports.map(r => {
            return {
                parent: 'sale-report-gt', text: r.name, id: 'sale-report-gt-' + r.id, url: 'sale-get', params: {folder: 'report', file: 'view', id: r.id}, p: p.GT_REPORT
            }
        }))
        res.locals.moduleNavigations = root.nav.build_pages(pages, req);
    } catch (error) {
        res.locals.moduleNavigations = root.nav.build_pages(root.nav.pages, req);
    }
    res.locals.moduleName = root.name;
    next();    
})

const controller = require('./controller');
rt.get('sale-startpage', '/', controller.startpage);
rt.get('sale-orders', '/orders', controller.orders);
rt.get('sale-orders-form', '/order', controller.order_form);

rt.get('sale-quotations', '/quotations', controller.quotations);
rt.get('sale-quotations-form', '/quotation', controller.quotation_form);
rt.get('sale-customers', '/customers', controller.customers);

rt.get('sale-price', '/price', controller.price);
rt.get('sale-price-products', '/price/products', controller.price_item);

rt.get('sale-import', '/import', controller.import);

rt.get('sale-returns', '/return/orders', controller.orders_return);
rt.get('sale-return-form', '/return/order', controller.order_return_form);

const fs = require('fs');
rt.get('sale-get', '/:folder/:file', function(req, res, next){
    try {
        req.required('sale_manage', 'sale_' + req.params.folder, `sale_${req.params.folder}_${req.params.file}`);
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
        res.render(`sale:${req.params.folder}/${req.params.file}`);
    } catch (error) {
        next(error);
    }
});

rt.build(root.router);
root.nav.register([
    {parent: 'root', id: 'sale-orders', url: "sale-orders", text: 'Đơn hàng', p: p.VIEW_ORDER},
    {parent: 'root', id: 'sale-quotations', url: "sale-quotations", text: 'Báo giá', p: p.QUOTE_VIEW},
    {parent: 'root', id: 'sale-returns', url: 'sale-returns', text: 'Trả hàng', p: p.MANAGE},
    {parent: 'root', id: 'sale-customers', url: 'wh-customers', text: 'Khách hàng', p: p.MANAGE_CUSTOMER},
    {parent: 'root', id: 'sale-lia', url: "#", text: 'Công nợ', children: [
        {text: 'Phiếu công nợ', id: 'sale-lia-list', url: 'sale-get', p: p.LIA_VIEW, params: {folder: 'liabilities', file: 'list'}},
        ]
    },
    {parent: 'root', id: 'sale-report-gt', url: "#", text: 'Báo cáo', p: p.GT_REPORT, children: []},
    {parent: 'root', id: 'sale-integ', url: "#", text: 'Tích hợp', p: p.VIEW_ORDER, children: []},
    {parent: 'root', id: 'sale-setting', url: "#", text: 'Cài đặt', children: [
            {text: 'Bảng giá', id: 'sale-price', url: 'sale-price', p: p.PRICE},
            {text: 'Chung', id: 'sale-setting-general', url: 'sale-get', params: {folder: 'settings', file: 'general'}, p: p.MANAGE},
            {text: 'CT Khuyến mãi', id: 'sale-promotion', url: 'sale-get', params: {folder: 'promotion', file: 'list'}, p: p.PRO_MANAGE},
            {text: 'Nhóm khách hàng', id: 'sale-customer-group', url: 'sale-get', params: {folder: 'customer', file: 'group'}, p: p.CUST_MANAGE},
            {text: 'Tài khoản ngân hàng', id: 'sale-bank-account', url: 'sale-get', params: {folder: 'settings', file: 'bank_account'}, p: p.CUST_MANAGE},
            // {text: 'Lái Xe', id: 'tp-setting-driver', url: 'tp-get', params: {folder: 'settings', file: 'drivers'}},
        ]
    },
    {parent: 'root', id: 'sale-helps', url: "common-docs", params: {folder: 'sale', file: 'readme'}, text: 'Help', p: p.VIEW},
])

module.exports = root;