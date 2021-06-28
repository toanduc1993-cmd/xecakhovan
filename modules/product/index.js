const core = require('template-core'), 
    NavigationBuilder = core.NavigationBuilder,
    RouteBuilder = core.RouteBuilder;

const p = require('./auth');
var root = {
    id: 'product',
    prefix: "/admin/product",
    name: 'Products',
    permissions: p,
    startpage: 'product-list',
    router: core.Router(),
    models: [
        'product.attribute','product.category', 'product.manufacturer', 'product', 'product.supplier', 'product.price.history',
        'supplier.product',
    'product.crawlmap']
};

/**
 * TODO: navigation are currently shared among all instances
 */
var nav = new NavigationBuilder();
var rt = new RouteBuilder(root.prefix);
root.router.use(core.auth.authenticated);
root.router.use(function(req, res, next){
    res.locals.moduleNavigations = nav.build(req);
    res.locals.moduleName = 'Product';
    next();    
})

const controller = require('./controller');
rt.get('product-list', '/list', controller.list);
rt.get('product-list', '/view', controller.view);
rt.get('resource-unit', '/units', controller.unit);
rt.get('resource-unit-category', '/units/categories', controller.unit_category);
rt.get('product-manufacturer', '/manufacturers', controller.manufacturer);
rt.get('product-category', '/categories', controller.category);
rt.get('product-attribute', '/attributes', controller.attributes);
rt.get('product-supplier', '/suppliers', controller.suppliers);
rt.get('product-supplier-product', '/supplier/:supplier/products', controller.supplier_products);
rt.get('product-price-history', '/price/history', controller.price_history);
rt.get('product-import', '/import', controller.import);

rt.build(root.router);
nav.register([
    { 
        parent: 'root', 
        id: 'product-list',
        url: 'product-list', 
        text: 'Products', 
        p: p.VIEW
    },
    {parent: 'root',id: 'product-other',url: '#', text: 'Khác', p: p.VIEW},
    {parent: 'product-other', id: 'product-price-history', url: 'product-price-history', text: 'Lịch sử giá', p: p.VIEW_PRICE_HISTORY},
    {parent: 'root',id: 'product-setting',url: '#', text: 'Settings', p: p.VIEW},
    {parent: 'product-setting', id: 'product-supplier', url: 'product-supplier', text: 'Nhà cung cấp', p: p.MANAGE},
    {parent: 'product-setting', id: 'product-unit', url: 'resource-unit', text: 'Units', p: p.VIEW_UNIT},
    {parent: 'product-setting', id: 'product-unit-category', url: 'resource-unit-category', text: 'Units Categories', p: p.VIEW_UNIT},
    {parent: 'product-setting', id: 'product-manufacturer', url: 'product-manufacturer', text: 'Manufacturers', p: p.VIEW_MANUFACTURER},
    {parent: 'product-setting', id: 'product-category', url: 'product-category', text: 'Categories', p: p.VIEW_CATEGORY},
    {parent: 'product-setting', id: 'product-attribute', url: 'product-attribute', text: 'Attributes', p: p.VIEW_ATTRIBUTE},

])

module.exports = root;