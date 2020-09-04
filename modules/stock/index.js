const core = require('template-core'), 
    NavigationBuilder = core.NavigationBuilder,
    RouteBuilder = core.RouteBuilder;

const p = require('./auth');
var root = {
    id: 'stock',
    prefix: "/admin/stock",
    name: 'Inventory & Stock',
    permissions: p,
    startpage: 'stock-startpage',
    router: core.Router(),
    models: ['stock.location', 'stock.inventory']
};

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
rt.get('stock-startpage', '/', controller.startpage);
rt.get('stock-location', '/locations', controller.locations);
rt.get('stock-supplier', '/suppliers', controller.suppliers);

const inventories = require('./inventories');

rt.get('stock-inventories-view', '/inventories/view', inventories.view);
rt.get('stock-inventories-create', '/inventories/:operation/create', inventories.create);

rt.post('stock-inventories-save', '/inventories/save', inventories.save);
rt.post('stock-pre-execute', '/inventories/pre-execute', inventories.check_pre_execute);
rt.get('stock-inventories-report', '/inventories/report', inventories.report);

rt.get('stock-inventories', '/inventories/:operation?', inventories.list);

rt.build(root.router);
nav.register([
    {parent: 'root', id: 'stock-inventories', url: "#", text: 'Xuất Nhập Kho', p: p.VIEW},
    {parent: 'stock-inventories', id: 'stock-inventories-in', url: "stock-inventories", params: {operation: 1}, text: 'Nhập kho từ NCC', p: p.VIEW},
    {parent: 'stock-inventories', id: 'stock-inventories-to-supplier', url: "stock-inventories", params: {operation: 2}, text: 'Xuất trả NCC', p: p.VIEW},
    {parent: 'stock-inventories', id: 'stock-inventories-int', url: "stock-inventories", params: {operation: 5}, text: 'Điều chuyển', p: p.VIEW},
    {parent: 'stock-inventories', id: 'stock-inventories-to-customer', url: "stock-inventories", params: {operation: 3}, text: 'Xuất bán hàng', p: p.VIEW},
    {parent: 'root', id: 'stock-report', url: 'stock-inventories-report', text: 'Báo cáo', p: p.VIEW},
    {parent: 'root', id: 'stock-setting', url: '#', text: 'Settings', p: p.MANAGE},
    {parent: 'stock-setting', id: 'stock-location', url: 'stock-location', text: 'Danh Sách Kho', p: p.MANAGE_LOCATION},
    //{parent: 'stock-setting', id: 'stock-supplier', url: 'stock-supplier', text: 'Nhà cung cấp', p: p.MANAGE_SUPPLIERS},
])

module.exports = root;