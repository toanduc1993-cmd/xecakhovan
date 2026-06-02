const core = require('template-core'), 
    NavigationBuilder = core.NavigationBuilder,
    RouteBuilder = core.RouteBuilder;

const { addFilter } = require('template-core/lib/hooks');
const p = require('./auth');
const { product_check_avaiability } = require('./filters');
var root = {
    id: 'btnet',
    //icon: 'fa fa-shopping-cart',
    prefix: "/admin/btnet",
    name: 'BTNET',
    permissions: p,
    startpage: 'bt-product',
    router: core.Router(),
    models: [
        'bt.category',
        'bt.product.category',
        'bt.target',
        'bt.target.detail',
        'bt.product',
        'bt.saleman',
        'bt.saleman.checkin',
        'bt.saleman.route',
        'bt.report.001',
        'bt.report.002',
        'bt.report.003',
        'bt.report.004',
    ]
};
root.install = async function(db){
    const Setting = db.getModel('res.setting');
    const Enum = db.getModel('res.enum');
    const enums = [
        //{id: 'pu.order.seq',name: 'Đơn mua',module: 'pu',category: Enum.categories.SEQUENCE,evalue: 'pu.order',description: ""},
    ]
    const settings = [
        {id: 'bt.saleman.sale_price', name: 'Bảng giá mặc định BTNET Saleman', description: '', category: 'bt.saleman', module: 'btnet',datatype:'number', _value: '0'},
        {id: 'bt.saleman.shipping_carrier', name: 'Đơn vị vận chuyển mặc định BTNET Saleman', description: '', category: 'bt.saleman', module: 'btnet',datatype:'number', _value: '0'},
        {id: 'bt.saleman.customer_group', name: 'Nhóm khách hàng BTNET Saleman', description: '', category: 'bt.saleman', module: 'btnet',datatype:'number', _value: '155'},
        // Pilot DMS realign — tier KH (doanh số TB tháng trong cửa sổ ngày) + target KPI K1/K4
        {id: 'bt.saleman.tier_window_days', name: 'Cửa sổ tính tier (ngày)', description: 'Số ngày gần nhất để tính doanh số → tier', category: 'bt.saleman', module: 'btnet', datatype: 'number', _value: '90'},
        {id: 'bt.saleman.tier_a_monthly', name: 'Ngưỡng tier A (VND/tháng)', description: 'Doanh số TB tháng ≥ giá trị này → tier A', category: 'bt.saleman', module: 'btnet', datatype: 'number', _value: '5000000'},
        {id: 'bt.saleman.tier_b_monthly', name: 'Ngưỡng tier B (VND/tháng)', description: 'Doanh số TB tháng ≥ giá trị này → tier B (còn lại C)', category: 'bt.saleman', module: 'btnet', datatype: 'number', _value: '1000000'},
        {id: 'bt.saleman.kpi_k1_target', name: 'Target K1 — doanh số tháng (VND)', description: 'Mục tiêu doanh số tháng cho mỗi CVKD (KPI K1)', category: 'bt.saleman', module: 'btnet', datatype: 'number', _value: '14000000000'},
        {id: 'bt.saleman.kpi_k4_target', name: 'Target K4 — thành viên mới', description: 'Mục tiêu số KH mới/tháng cho mỗi CVKD (KPI K4)', category: 'bt.saleman', module: 'btnet', datatype: 'number', _value: '15'},
        {id: 'bt.saleman.kpi_k5_target_wards', name: 'Target K5 — số xã VNPost', description: 'Tổng số xã bưu điện cần phủ (mẫu số KPI K5)', category: 'bt.saleman', module: 'btnet', datatype: 'number', _value: '9'},
    ]
    for(let setting of settings){
        await Setting.write(setting, {write_only: true});
    }
    for(let e of enums){
        await Enum.write(e, {write_only: true});
    }
}
//const worker = require('./worker');
root.init = function(app){
    //worker.listen(app.db);
    addFilter('sale.order_check_avaiability', 'btnet', product_check_avaiability, 10, 5);
    root.install(app.db);
}
root.loaded = function(){
    const loyalty = require('../loyalty/providers');
    loyalty.register(
        'condition',
        'btnet_saleman_only',
        require('./loyalty/btnet_saleman_only'),
        { label: 'Đơn do BTNET Saleman tạo', view: 'cond_generic_toggle' }
    );
}

var nav = new NavigationBuilder();
var rt = new RouteBuilder(root.prefix);
root.build_menu = async function(req){
    //load dynamic menu
    try {
        const Report = req.db.getModel('rp.basic');
        let reports = await Report.search([['group_label', '=', 'BTNET']], {orderBy: 'display_index DESC'});
        let pages = nav.pages.concat(reports.map(r => {
            return {
                parent: 'bt-report', text: r.name, id: 'bt-report-' + r.id, url: 'rp-get', params: {
                    folder: 'basic', 
                    file: 'form', 
                    id: r.id,
                    module: root.id,
                }, p: p.VIEW
            }
        }));
        return nav.build_pages(pages, req);
    } catch (error) {
        req.core.logger.warn({err: error.message, module: 'btnet'}, 'nav report pages load failed');
    }
}
root.router.use(core.auth.authenticated);
root.router.use(async function(req, res, next){
    res.locals.moduleNavigations = await root.build_menu(req);
    res.locals.moduleName = root.name;
    next();    
})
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
            res.render(`btnet:${view}`, Object.assign({}, req.params, {
                is_manager: req.allowTo(p.MANAGE)
            }));
        } catch (error) {
            next(error);
        }
    }
}
rt.get('bt-product', '/products', get({folder: '.', file: 'list', auth: [p.VIEW]}));
rt.get('bt-category', '/categories', get({folder: '.', file: 'category', auth: [p.VIEW]}));
rt.get('bt-target', '/targets', get({folder: '.', file: 'target', auth: [p.VIEW]}));
rt.get('bt-target-progress', '/target/progress', get({folder: '.', file: 'target-progress', auth: [p.VIEW]}));
rt.build(root.router);
nav.register([
    {parent: 'root', id: 'bt-products', url: "bt-product", text: 'Sản phẩm', p: p.VIEW},
    {parent: 'root', id: 'bt-category', url: "bt-category", text: 'Danh mục', p: p.VIEW},
    {parent: 'root', id: 'bt-target', url: "bt-target", text: 'Chỉ tiêu', p: p.VIEW},
    {parent: 'root', id: 'bt-report', url: "#", text: 'Báo cáo', p: p.VIEW},
    {parent: 'root', id: 'rp-helps', url: "common-docs", params: {folder: 'btnet', file: 'readme'}, text: 'Help', p: p.VIEW},
])

module.exports = root;