const core = require('template-core'), 
    NavigationBuilder = core.NavigationBuilder,
    RouteBuilder = core.RouteBuilder;

const p = require('./auth');
var root = {
    id: 'integ-dms',
    prefix: "/integration/dms",
    name: 'Tích hợp DMS',
    permissions: p,
    //startpage: 'product-list',
    router: core.Router(),
    models: [
        'dms.product',
        'dms.customer',
        'dms.sale.order',
]
};
root.install = async function(db){
    const Setting = db.getModel('res.setting');
    const Enum = db.getModel('res.enum');
    const enums = [
        //{id: 'product.supplier.seq',name: 'Nhà cung cấp',module: 'product',category: Enum.categories.SEQUENCE,evalue: 'product.supplier.seq',description: "ID sequence NCC"},
    ]
    const settings = [
        {id: 'integ.dms.client', name: 'DMS Client ID', description: '', category: 'integ.dms', module: 'integ-dms',datatype:'string', _value: '-'},
        {id: 'integ.dms.client2', name: 'DMS Client 2', description: 'Đồng bộ theo API custom', category: 'integ.dms', module: 'integ-dms',datatype:'string', _value: '-'},
        {id: 'integ.dms.default_category', name: 'DMS Danh mục mặc định', description: '', category: 'integ.dms', module: 'integ-dms',datatype:'number', _value: '1'},
        {id: 'integ.dms.default_manufacturer', name: 'DMS NSX mặc định', description: '', category: 'integ.dms', module: 'integ-dms',datatype:'number', _value: '1'},
        {id: 'integ.dms.default_sale_price', name: 'DMS Bảng giá mặc định', description: '', category: 'integ.dms', module: 'integ-dms',datatype:'number', _value: '1'},
        {id: 'integ.dms.default_owner', name: 'DMS Chủ hàng mặc định', description: '', category: 'integ.dms', module: 'integ-dms',datatype:'number', _value: '1'},
        {id: 'integ.dms.default_customer', name: 'DMS Khách hàng mặc định', description: '', category: 'integ.dms', module: 'integ-dms',datatype:'number', _value: '1'},
        {id: 'integ.dms.default_address', name: 'DMS Địa chỉ mặc định', description: '', category: 'integ.dms', module: 'integ-dms',datatype:'number', _value: '1'},
        {id: 'integ.dms.disable_promotion', name: 'Không dùng CTKM của Lilog', description: '', category: 'integ.dms', module: 'integ-dms',datatype:'string', _value: 'false'},
    ]
    for(let setting of settings){
        await Setting.write(setting, {write_only: true});
    }
    for(let e of enums){
        await Enum.write(e, {write_only: true});
    }
}

const providers = require('template-core/services/providers');
providers.register_file(path.resolve(__dirname, './dms_client'));
providers.register_file(path.resolve(__dirname, './dms_btcom'));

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
            res.render(`integ-dms:${view}`, Object.assign({}, req.params));
        } catch (error) {
            next(error);
        }
    }
}

const modProduct = require('../product');
modProduct.nav.insert(2, {
    parent: 'root', id: 'integ-dms', url: '#', text: 'Tích hợp DMS', p: p.MANAGE,
    children: [
        {id: 'integ-dms-product', url: 'integ-dms-product', text: 'Sản phẩm', p: p.MANAGE},
    ]
});
root.router.use("/product", function(req, res, next){
    res.locals.moduleNavigations = modProduct.nav.build(req);
    res.locals.moduleName = modProduct.name;
    next();
})
rt.get('integ-dms-product', '/product/list', get({folder: '.', file: 'products', auth: [p.MANAGE]}));


//Module sale
const modSale = require('../sale');
modSale.nav.insert(7, {
    parent: 'root', id: 'integ-dms', url: '#', text: 'Tích hợp DMS', p: p.MANAGE,
    children: [
        {id: 'integ-dms-customers', url: 'integ-dms-sale', text: 'Đơn hàng', p: p.MANAGE},
        {id: 'integ-dms-customers', url: 'integ-dms-customer', text: 'Khách hàng', p: p.MANAGE},
    ]
});
root.router.use("/sale", function(req, res, next){
    res.locals.moduleNavigations = modSale.nav.build(req);
    res.locals.moduleName = modSale.name;
    next();
});
rt.get('integ-dms-customer', '/sale/customers', get({folder: '.', file: 'customers', auth: [p.MANAGE]}));
rt.get('integ-dms-sale', '/sale/orders', get({folder: '.', file: 'orders', auth: [p.MANAGE]}));

rt.build(root.router);

module.exports = root;