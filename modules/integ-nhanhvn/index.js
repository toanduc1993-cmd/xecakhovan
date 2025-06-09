const core = require('template-core'), 
    NavigationBuilder = core.NavigationBuilder,
    RouteBuilder = core.RouteBuilder;

const p = require('./auth');
var root = {
    id: 'integ-nhanhvn',
    prefix: "/integration/nhanhvn",
    name: 'Tích hợp Nhanh.vn',
    permissions: p,
    //startpage: 'product-list',
    router: core.Router(),
    models: [
        'nhanhvn.sale.order',
        'nhanhvn.product',
        'nhanhvn.location',
]
};
root.install = async function(db){
    const Setting = db.getModel('res.setting');
    const Enum = db.getModel('res.enum');
    const enums = [
        //{id: 'product.supplier.seq',name: 'Nhà cung cấp',module: 'product',category: Enum.categories.SEQUENCE,evalue: 'product.supplier.seq',description: "ID sequence NCC"},
    ]
    const settings = [
        {id: 'integ.nhanhvn.default_category', name: 'Nhanh.vn Danh mục mặc định', description: '', category: 'integ.nhanhvn', module: 'integ-nhanhvn',datatype:'number', _value: '1'},
        {id: 'integ.nhanhvn.default_manufacturer', name: 'Nhanh.vn NSX mặc định', description: '', category: 'integ.nhanhvn', module: 'integ-nhanhvn',datatype:'number', _value: '1'},
        {id: 'integ.nhanhvn.default_sale_price', name: 'Nhanh.vn Bảng giá mặc định', description: '', category: 'integ.nhanhvn', module: 'integ-nhanhvn',datatype:'number', _value: '1'},
        {id: 'integ.nhanhvn.default_owner', name: 'Nhanh.vn Chủ hàng mặc định', description: '', category: 'integ.nhanhvn', module: 'integ-nhanhvn',datatype:'number', _value: '1'},
        {id: 'integ.nhanhvn.default_customer', name: 'Nhanh.vn Khách hàng mặc định', description: '', category: 'integ.nhanhvn', module: 'integ-nhanhvn',datatype:'number', _value: '1'},
        {id: 'integ.nhanhvn.default_address', name: 'Nhanh.vn Địa chỉ mặc định', description: '', category: 'integ.nhanhvn', module: 'integ-nhanhvn',datatype:'number', _value: '1'},
        {id: 'integ.nhanhvn.default_warehouse', name: 'Nhanh.vn kho xuất mặc định', description: '', category: 'integ.nhanhvn', module: 'integ-nhanhvn',datatype:'number', _value: '1'},
        {id: 'integ.nhanhvn.disable_promotion', name: 'Không dùng CTKM của Lilog', description: '', category: 'integ.nhanhvn', module: 'integ-nhanhvn',datatype:'string', _value: 'false'},
        {id: 'integ.nhanhvn.client', name: 'NhanhVN Client', description: '', category: 'integ.nhanhvn', module: 'integ-nhanhvn',datatype:'string', _value: 'nhanhvn'},
        {id: 'integ.nhanhvn.inventory_warehouse', name: 'NhanhVN Warehouses', description: 'Danh sách kho lấy số tồn', category: 'integ.nhanhvn', module: 'integ-nhanhvn',datatype:'array_int', _value: '1'},
    ]
    for(let setting of settings){
        await Setting.write(setting, {write_only: true});
    }
    for(let e of enums){
        await Enum.write(e, {write_only: true});
    }
}

const providers = require('template-core/services/providers');
providers.register_file(path.resolve(__dirname, './nhanhvn'));

const worker = require('./worker');
root.init = function(app){
    root.install(app.db);
    worker.listen(app.db);
}
/**
 * TODO: navigation are currently shared among all instances
 */
var rt = new RouteBuilder(root.prefix);
root.router.get("/:id/oauth", async function(req, res, next){
    try {
        const ServiceProvider = req.db.getModel('sys.service.provider');
        const client = await ServiceProvider.get_provider(req.params.id);
        const token = await client.get_access_token(req.query.accessCode);
        if (token.code == 1){
            //update
            const provider = await ServiceProvider.findById(req.params.id);
            const conf = provider.config;
            conf.accessToken = token.accessToken;
            conf.businessId = token.businessId;
            await ServiceProvider.write({
                id: provider.id,
                config: conf
            });
        }
        res.send("OK")
    } catch (error) {
        req.core.logger.error({stack: error.stack}, error.message);
        res.send('ERR');
    }
});
root.router.post("/:id/webhook", async function(req, res, next){
    try {
        const ServiceProvider = req.db.getModel('sys.service.provider');
        const client = await ServiceProvider.get_provider(req.params.id);
        if (client.check_webhook(req.body)){
            const Order = req.db.getModel('nhanhvn.sale.order');
            await Order.handle_webhook(req.body, client);
        }
        res.send("OK")
    } catch (error) {
        req.core.logger.error({stack: error.stack, category: 'integ-nhanhvn.error'}, error.message);
        res.status(400).send('ERR: ' + error.message);
    }
})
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
            res.render(`integ-nhanhvn:${view}`, Object.assign({}, req.params));
        } catch (error) {
            next(error);
        }
    }
}

const modProduct = require('../product');
modProduct.nav.register([{
    parent: 'product-integ', id: 'integ-nhanhvn-product', url: 'integ-nhanhvn-product', text: 'Nhanh.vn - Sản phẩm', p: p.MANAGE
}]);
root.router.use("/product", function(req, res, next){
    res.locals.moduleNavigations = modProduct.nav.build(req);
    res.locals.moduleName = modProduct.name;
    next();
})
rt.get('integ-nhanhvn-product', '/product/list', get({folder: '.', file: 'products', auth: [p.MANAGE]}));


//Module sale
const modSale = require('../sale');
modSale.nav.register([
    {parent: 'sale-integ', id: 'integ-nhanhvn-customers', url: 'integ-nhanhvn-sale', text: 'Nhanh.vn - Đơn hàng', p: p.MANAGE},
]);
root.router.use("/sale", function(req, res, next){
    res.locals.moduleNavigations = modSale.nav.build(req);
    res.locals.moduleName = modSale.name;
    next();
});
rt.get('integ-nhanhvn-sale', '/sale/orders', get({folder: '.', file: 'orders', auth: [p.MANAGE]}));

rt.build(root.router);

module.exports = root;