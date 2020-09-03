const core = require('template-core'), 
    NavigationBuilder = core.NavigationBuilder,
    RouteBuilder = core.RouteBuilder;

const p = require('./auth');
var root = {
    id: 'sale',
    prefix: "/admin/sale",
    name: 'Sales',
    permissions: p,
    startpage: 'sale',
    router: core.Router(),
    models: ['sale.store', 'sale.session','sale.promotion', 'sale.order']
};

const slack = require('./slack');
root.init = function(app){
    root.slack = new slack(app.db);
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
rt.get('sale', '/', controller.sales);
rt.get('sale-settings', '/settings', controller.settings);
rt.get('sale-order', '/order', controller.saleorder);
rt.get('sale-store', '/stores', controller.stores);
rt.get('sale-promotion', '/promotions', controller.promotions);
rt.get('sale-pos', '/pos', controller.pos);
rt.get('sale-active-promotion', '/promotions/active', controller.promotions_active);
rt.get('sale-confirm1', '/orders/confirm1', controller.confirm1);

rt.build(root.router);
nav.register([
    {parent: 'root', id: 'sale', url: "#", text: 'Bán hàng', p: p.VIEW},
    {parent: 'root', id: 'sale-promotion', url: "sale-promotion", text: 'Khuyến Mãi', p: p.VIEW},
    {parent: 'root', id: 'sale-pos', url: "sale-pos", text: 'POS', p: p.POS_CREATE_ORDER},
    {parent: 'root', id: 'sale-setting', url: '#', text: 'Settings', p: p.MANAGE},
    {parent: 'sale-setting', id: 'sale-store', url: 'sale-store', text: 'Cửa hàng', p: p.MANAGE},
    {parent: 'sale-setting', id: 'sale-setting-general', url: 'sale-settings', text: 'Chung', p: p.MANAGE},
    {parent: 'sale', id: 'sale-orders', url: 'sale', text: 'Danh sách đơn hàng', p: p.VIEW},
    {parent: 'sale', id: 'sale-confirm1', url: 'sale-confirm1', text: 'Duyệt đơn hàng', p: p.ORDER_CONFIRM1},
    {parent: 'sale', id: 'sale-confirm2', url: 'sale-confirm2', text: 'Duyệt đơn hàng', p: p.ORDER_CONFIRM2},
])
root.portalnav = [
    {parent: 'root', id: 'sale-market', url: "portal-page", text: "Chợ", params: {module: 'sale', page: 'store'}}
]
module.exports = root;