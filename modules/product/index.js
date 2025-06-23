const core = require('template-core'), 
    NavigationBuilder = core.NavigationBuilder,
    RouteBuilder = core.RouteBuilder;

const p = require('./auth');
var root = {
    id: 'product',
    prefix: "/admin/product",
    name: 'Sản phẩm',
    permissions: p,
    startpage: 'product-list',
    router: core.Router(),
    nav: new NavigationBuilder(),
    models: [
        'product.attribute',
        'product.category', 
        'product.category.attribute',
        'product.manufacturer', 'product', 'product.supplier', 'product.price.history',
        'supplier.product',
        'product.units',
        'product.attribute.values',
        'product.instock',
        'product.category.tree',
        'product.crawlmap',
        'product.mro',
        'product.combo',
        'supplier.user',
]
};
root.install = async function(db){
    const Setting = db.getModel('res.setting');
    const Enum = db.getModel('res.enum');
    const enums = [
        {id: 'product.supplier.seq',name: 'Nhà cung cấp',module: 'product',category: Enum.categories.SEQUENCE,evalue: 'product.supplier.seq',description: "ID sequence NCC"},
    ]
    const settings = [
        {id: 'product.code.prefix', name: 'Tiền tố mã SP', description: '', category: 'product.code', module: 'product',datatype:'string', _value: '1A'},
        {id: 'product.code.suffix-length', name: 'Độ dài hậu tố mã SP', description: '', category: 'product.code', module: 'product',datatype:'number', _value: '4'},
        {id: 'product.api.mro.url', name: 'URL tích hợp MRO', description: '', category: 'product.api', module: 'product',datatype:'string', _value: 'http://supper-mro.chanh.de'},
        {id: 'product.api.mro.access_token', name: 'Token tích hợp MRO', description: '', category: 'product.api', module: 'product',datatype:'string', _value: '-'},
        {id: 'product.api.mro.default_category', name: 'Danh mục mặc định', description: '', category: 'product.api', module: 'product',datatype:'number', _value: '1'},
        {id: 'product.api.mro.default_manufacturer', name: 'NSX mặc định', description: '', category: 'product.api', module: 'product',datatype:'number', _value: '1'},
        {id: 'product.api.mro.default_sale_price', name: 'Bảng giá mặc định', description: '', category: 'product.api', module: 'product',datatype:'number', _value: '1'},
    ]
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
var rt = new RouteBuilder(root.prefix);
root.router.use(core.auth.authenticated);
root.router.use(function(req, res, next){
    res.locals.moduleNavigations = root.nav.build(req);
    res.locals.moduleName = 'Sản phẩm';
    next();    
})

const controller = require('./controller');
rt.get('product-list', '/list', controller.list);
rt.get('product-view', '/view', controller.view);
rt.get('resource-unit', '/units', controller.unit);
rt.get('resource-unit-category', '/units/categories', controller.unit_category);
rt.get('product-manufacturer', '/manufacturers', controller.manufacturer);
rt.get('product-category', '/categories', controller.category);
rt.get('product-attribute', '/attributes', controller.attributes);
rt.get('product-supplier', '/suppliers', controller.suppliers);
rt.get('product-supplier-user', '/suppliers/users', controller.supplier_users);
rt.get('product-supplier-product', '/supplier/:supplier/products', controller.supplier_products);
rt.get('product-price-history', '/price/history', controller.price_history);
rt.get('product-units', '/product/units', controller.product_units);
rt.get('product-import', '/import', controller.import);
//rt.get('product-integration', '/integration', controller.mro);
function get(opts) {
    return async function (req, res, next) {
        try {
            req.required(...opts.auth);
            let view;
            if (opts.folder == '.'){
                view = opts.file;
            }else{
                view = `${opts.folder}/${opts.file}`;
            }
            let data = {
            };
            res.render(`${root.id}:${view}`, Object.assign({}, req.params, data));
        } catch (error) {
            next(error);
        }
    }
}
rt.get('product-combo', '/combo', get({folder: '.', file: 'product-combo', auth: [p.MANAGE]}));

rt.build(root.router);
root.nav.register([
    { 
        parent: 'root', 
        id: 'product-list',
        url: 'product-list', 
        text: 'Sản phẩm', 
        p: p.VIEW
    },
    {parent: 'root', id: 'product-supplier', url: 'product-supplier', text: 'Nhà cung cấp', p: p.MANAGE},
    {parent: 'root', id: 'product-combo', url: 'product-combo', text: 'Combo', p: p.MANAGE},
    {parent: 'root', id: 'product-integ', url: "#", text: 'Tích hợp', p: p.VIEW, children: []},
    {parent: 'root',id: 'product-other',url: '#', text: 'Khác', p: p.VIEW},
    {parent: 'product-other', id: 'product-price-history', url: 'product-price-history', text: 'Lịch sử giá', p: p.VIEW_PRICE_HISTORY},
    {parent: 'root',id: 'product-setting',url: '#', text: 'Cài đặt', p: p.VIEW},
    {parent: 'product-setting', id: 'product-unit', url: 'resource-unit', text: 'Đơn vị tính', p: p.VIEW_UNIT},
    {parent: 'product-setting', id: 'product-units', url: 'product-units', text: 'Đơn vị tính của sản phẩm', p: p.VIEW},
    {parent: 'product-setting', id: 'product-unit-category', url: 'resource-unit-category', text: 'Danh mục đơn vị tính', p: p.VIEW_UNIT},
    {parent: 'product-setting', id: 'product-manufacturer', url: 'product-manufacturer', text: 'Hãng sản xuất', p: p.VIEW_MANUFACTURER},
    {parent: 'product-setting', id: 'product-category', url: 'product-category', text: 'Danh mục sản phẩm', p: p.VIEW_CATEGORY},
    {parent: 'product-setting', id: 'product-attribute', url: 'product-attribute', text: 'Thuộc tính sản phẩm', p: p.VIEW_ATTRIBUTE},
    {parent: 'product-setting', id: 'supplier-user', url: 'product-supplier-user', text: 'Phân quyền nhà cung cấp', p: p.MANAGE},

])

module.exports = root;