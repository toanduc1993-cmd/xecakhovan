const core = require('template-core'), 
    NavigationBuilder = core.NavigationBuilder,
    RouteBuilder = core.RouteBuilder;

const p = require('./auth');
var root = {
    id: 'integ-utop',
    prefix: "/integration/utop",
    name: 'Tích hợp UTOP',
    permissions: p,
    //startpage: 'product-list',
    router: core.Router(),
    models: [
        'utop.sale.order',
        'utop.product'
]
};
root.install = async function(db){
    const Setting = db.getModel('res.setting');
    const Enum = db.getModel('res.enum');
    const enums = [
        //{id: 'product.supplier.seq',name: 'Nhà cung cấp',module: 'product',category: Enum.categories.SEQUENCE,evalue: 'product.supplier.seq',description: "ID sequence NCC"},
    ]
    const settings = [
        {id: 'integ.utop.default_category', name: 'UTOP Danh mục mặc định', description: '', category: 'integ.utop', module: 'integ-utop',datatype:'number', _value: '1'},
        {id: 'integ.utop.default_manufacturer', name: 'UTOP NSX mặc định', description: '', category: 'integ.utop', module: 'integ-utop',datatype:'number', _value: '1'},
        {id: 'integ.utop.default_sale_price', name: 'UTOP Bảng giá mặc định', description: '', category: 'integ.utop', module: 'integ-utop',datatype:'number', _value: '1'},
        {id: 'integ.utop.default_owner', name: 'UTOP Chủ hàng mặc định', description: '', category: 'integ.utop', module: 'integ-utop',datatype:'number', _value: '1'},
        {id: 'integ.utop.default_customer', name: 'UTOP Khách hàng mặc định', description: '', category: 'integ.utop', module: 'integ-utop',datatype:'number', _value: '1'},
        {id: 'integ.utop.default_address', name: 'UTOP Địa chỉ mặc định', description: '', category: 'integ.utop', module: 'integ-utop',datatype:'number', _value: '1'},
        {id: 'integ.utop.default_warehouse', name: 'UTOP kho xuất mặc định', description: '', category: 'integ.utop', module: 'integ-utop',datatype:'number', _value: '1'},
        {id: 'integ.utop.disable_promotion', name: 'Không dùng CTKM của Lilog', description: '', category: 'integ.utop', module: 'integ-utop',datatype:'string', _value: 'false'},
        {id: 'integ.utop.client', name: 'Utop Client', description: '', category: 'integ.utop', module: 'integ-utop',datatype:'string', _value: 'utop'},
        {id: 'integ.utop.inventory_warehouse', name: 'Utop Warehouses', description: 'Danh sách kho lấy số tồn', category: 'integ.utop', module: 'integ-utop',datatype:'array_int', _value: '1'},
    ]
    for(let setting of settings){
        await Setting.write(setting, {write_only: true});
    }
    for(let e of enums){
        await Enum.write(e, {write_only: true});
    }
}

const providers = require('template-core/services/providers');
providers.register_file(path.resolve(__dirname, './utop_client'));
// providers.register_file(path.resolve(__dirname, './utop_btcom'));

const worker = require('./worker');
root.init = function(app){
    root.install(app.db);
    worker.listen(app.db);
}
/**
 * TODO: navigation are currently shared among all instances
 */
var rt = new RouteBuilder(root.prefix);
root.router.use(core.auth.authenticated);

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
            res.render(`integ-utop:${view}`, Object.assign({}, req.params));
        } catch (error) {
            next(error);
        }
    }
}

const modProduct = require('../product');
modProduct.nav.register([{
    parent: 'product-integ', id: 'integ-utop-product', url: 'integ-utop-product', text: 'Utop - Sản phẩm', p: p.MANAGE
}]);
root.router.use("/product", function(req, res, next){
    res.locals.moduleNavigations = modProduct.nav.build(req);
    res.locals.moduleName = modProduct.name;
    next();
})
rt.get('integ-utop-product', '/product/list', get({folder: '.', file: 'products', auth: [p.MANAGE]}));


//Module sale
const modSale = require('../sale');
modSale.nav.register([
    {parent: 'sale-integ', id: 'integ-utop-customers', url: 'integ-utop-sale', text: 'UTOP - Đơn hàng', p: p.MANAGE},
]);
root.router.use("/sale", function(req, res, next){
    res.locals.moduleNavigations = modSale.nav.build(req);
    res.locals.moduleName = modSale.name;
    next();
});
rt.get('integ-utop-sale', '/sale/orders', get({folder: '.', file: 'orders', auth: [p.MANAGE]}));

rt.build(root.router);

module.exports = root;