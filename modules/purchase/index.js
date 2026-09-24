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
        'pu.report01',
        'pu.report02',
        'pu.order.risk',
        'pu.order.risk.line',
        'pu.order.plan',
        'pu.order.plan.line',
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
    ]
    const settings = [
        {id: 'pu.default_vat', name: 'VAT mặc định (%)', description: '', category: 'pu.default', module: 'pu',datatype:'number', _value: '10'},
        //chính sách tồn kho cho bảng kiểm soát rủi ro (views/order/risk.pug)
        {id: 'pu.risk.doi_target', name: 'DOI mục tiêu (ngày)', description: 'Số ngày bán dự trữ hướng tới. Dùng để tính SL nên mua = BQ bán/ngày × (DOI mục tiêu + Lead time) − Tồn khả dụng.', category: 'pu.risk', module: 'pu', datatype: 'number', _value: '10'},
        {id: 'pu.risk.doi_red', name: 'Ngưỡng DOI cờ ĐỎ (ngày)', description: 'Nếu DOI sau nhập > ngưỡng này thì gắn cờ ĐỎ (không duyệt).', category: 'pu.risk', module: 'pu', datatype: 'number', _value: '20'},
        {id: 'pu.risk.price_up', name: 'Ngưỡng tăng giá (%)', description: '% chênh giá nay so với giá lần nhập trước. Vượt ngưỡng → cờ vàng. Công thức: (Giá nay / Giá trước) − 1.', category: 'pu.risk', module: 'pu', datatype: 'number', _value: '5'},
        {id: 'pu.risk.sell_thru', name: 'Tiêu thụ lô trước tối thiểu (%)', description: 'SL đã bán từ lần nhập trước ÷ SL nhập trước. Dưới ngưỡng → cờ (lô cũ chưa tiêu hết, không nên nhập tiếp).', category: 'pu.risk', module: 'pu', datatype: 'number', _value: '70'},
        {id: 'pu.risk.trend_down', name: 'Ngưỡng giảm sức bán (%)', description: 'So sức bán tháng T-1 với bình quân 3 tháng. Giảm > ngưỡng → cờ. Công thức: (Bán T-1 / BQ 3 tháng) − 1.', category: 'pu.risk', module: 'pu', datatype: 'number', _value: '30'},
        {id: 'pu.risk.dev_max', name: 'Ngưỡng lệch SL đề xuất (%)', description: 'Chênh giữa SL đề xuất và SL nên mua. Vượt ngưỡng → cờ. Công thức: |SL đề xuất − SL nên mua| ÷ SL nên mua.', category: 'pu.risk', module: 'pu', datatype: 'number', _value: '20'},
        {id: 'pu.risk.exp_max', name: 'Tỉ lệ cận date tối đa (%)', description: 'SL cận date ÷ Tồn hiện tại. Vượt ngưỡng → cờ (tồn có nguy cơ hết hạn).', category: 'pu.risk', module: 'pu', datatype: 'number', _value: '10'},
        {id: 'pu.risk.exp_months', name: 'Coi là cận date khi còn dưới (tháng)', description: 'Lô có hạn dùng còn dưới X tháng thì coi là cận date để tính "SL cận date".', category: 'pu.risk', module: 'pu', datatype: 'number', _value: '3'},
        {id: 'pu.risk.intransit_days', name: 'Hàng đang về coi là đủ (ngày)', description: 'Chỉ đếm "Hàng đang về" cho các đơn dự kiến giao trong X ngày tới; đơn xa hơn không cộng vào tồn khả dụng.', category: 'pu.risk', module: 'pu', datatype: 'number', _value: '30'},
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
        {id: 10, purchasing: false, can_buy_material: false},
        {id: 20, purchasing: true, can_buy_material: false},
        {id: 30, purchasing: true, can_buy_material: true},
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

rt.get('pu-order-risk', '/order-risk', controller.order_risk);
rt.get('pu-order-plan', '/order-plan', controller.order_plan_list);
rt.get('pu-order-plan-form', '/order-plan-form', controller.order_plan);
rt.get('pu-order-plan-compare', '/order-plan-compare', controller.order_plan_compare);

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
    {parent: 'root', id: 'pu-order-plan', url: "pu-order-plan", text: 'Kế hoạch đặt hàng', p: p.PLAN_VIEW},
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