const core = require('template-core'), 
    NavigationBuilder = core.NavigationBuilder,
    RouteBuilder = core.RouteBuilder;

const p = require('./auth');
var root = {
    id: 'integ-mro',
    prefix: "/integration/mro",
    name: 'Tích hợp MRO',
    permissions: p,
    //startpage: 'product-list',
    router: core.Router(),
    models: [
        'mro.category',
        'mro.manufacturer',
        'mro.product',
        'mro.address',
        'mro.sale.order',
]
};
root.install = async function(db){
    const Setting = db.getModel('res.setting');
    const Enum = db.getModel('res.enum');
    const enums = [
        //{id: 'product.supplier.seq',name: 'Nhà cung cấp',module: 'product',category: Enum.categories.SEQUENCE,evalue: 'product.supplier.seq',description: "ID sequence NCC"},
    ]
    const settings = [
        {id: 'integ.mro.url', name: 'URL tích hợp MRO', description: '', category: 'integ.mro', module: 'integ-mro',datatype:'string', _value: 'https://supper-mro.chanh.de'},
        {id: 'integ.mro.access_token', name: 'Token tích hợp MRO', description: '', category: 'integ.mro', module: 'integ-mro',datatype:'string', _value: '-'},
        {id: 'integ.mro.default_category', name: 'Danh mục mặc định', description: '', category: 'integ.mro', module: 'integ-mro',datatype:'number', _value: '1'},
        {id: 'integ.mro.default_manufacturer', name: 'NSX mặc định', description: '', category: 'integ.mro', module: 'integ-mro',datatype:'number', _value: '1'},
        {id: 'integ.mro.default_sale_price', name: 'Bảng giá mặc định', description: '', category: 'integ.mro', module: 'integ-mro',datatype:'number', _value: '1'},
        {id: 'integ.mro.skip_orders', name: 'Skip first n orders', description: '', category: 'integ.mro', module: 'integ-mro',datatype:'number', _value: '60'},
        {id: 'integ.mro.default_owner', name: 'Chủ hàng mặc định', description: '', category: 'integ.mro', module: 'integ-mro',datatype:'number', _value: '1'},
        {id: 'integ.mro.default_customer', name: 'Khách hàng mặc định', description: '', category: 'integ.mro', module: 'integ-mro',datatype:'number', _value: '1'},
        {id: 'integ.mro.min_order_id', name: 'Id đơn hàng MRO nhỏ nhất', description: '', category: 'integ.mro', module: 'integ-mro',datatype:'number', _value: '0'},
    ]
    for(let setting of settings){
        await Setting.write(setting, {write_only: true});
    }
    for(let e of enums){
        await Enum.write(e, {write_only: true});
    }
}
const worker = require('./worker');
root.init = function(app){
    worker.listen(app.db);
    if (process.env.NODE_APP_INSTANCE === undefined || process.env.NODE_APP_INSTANCE == '0'){
        
    }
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
            res.render(`integ-mro:${view}`, Object.assign({}, req.params));
        } catch (error) {
            next(error);
        }
    }
}

const modProduct = require('../product');
modProduct.nav.insert(2, {
    parent: 'root', id: 'integ-mro', url: '#', text: 'Tích hợp MRO', p: p.MANAGE,
    children: [
        {id: 'integ-mro-product', url: 'integ-mro-product', text: 'Sản phẩm', p: p.MANAGE},
        {id: 'integ-mro-category', url: 'integ-mro-category', text: 'Danh mục sản phẩm', p: p.MANAGE},
        {id: 'integ-mro-mfr', url: 'integ-mro-mfr', text: 'Hãng sản xuất', p: p.MANAGE},
    ]
});
root.router.use("/product", function(req, res, next){
    res.locals.moduleNavigations = modProduct.nav.build(req);
    res.locals.moduleName = modProduct.name;
    next();
})
rt.get('integ-mro-category', '/product/categories', get({folder: '.', file: 'categories', auth: [p.MANAGE]}));
rt.get('integ-mro-mfr', '/product/manufacturers', get({folder: '.', file: 'manufacturers', auth: [p.MANAGE]}));
rt.get('integ-mro-product', '/product/product', get({folder: '.', file: 'products', auth: [p.MANAGE]}));

//Module sale
const modSale = require('../sale');
modSale.nav.register({
    parent: 'sale-integ', id: 'integ-mro', url: 'integ-mro-sale', text: 'MRO - Đơn hàng', p: p.MANAGE
});
root.router.use("/sale", function(req, res, next){
    res.locals.moduleNavigations = modSale.nav.build(req);
    res.locals.moduleName = modSale.name;
    next();
});
rt.get('integ-mro-sale', '/sale/orders', get({folder: '.', file: 'orders', auth: [p.MANAGE]}));

rt.build(root.router);

module.exports = root;