const core = require('template-core'), 
    NavigationBuilder = core.NavigationBuilder,
    RouteBuilder = core.RouteBuilder;

const p = require('./auth');
var root = {
    id: 'integ-cnv',
    prefix: "/integration/cnv",
    name: 'Tích hợp cnv',
    permissions: p,
    //startpage: 'product-list',
    router: core.Router(),
    models: [
        'cnv.sale.order',
        'cnv.product',
        'cnv.location',
]
};
root.install = async function(db){
    const Setting = db.getModel('res.setting');
    const Enum = db.getModel('res.enum');
    const enums = [
        //{id: 'product.supplier.seq',name: 'Nhà cung cấp',module: 'product',category: Enum.categories.SEQUENCE,evalue: 'product.supplier.seq',description: "ID sequence NCC"},
    ]
    const settings = [
        {id: 'integ.cnv.default_category', name: 'CNV Danh mục mặc định', description: '', category: 'integ.cnv', module: 'integ-nhanhvn',datatype:'number', _value: '1'},
        {id: 'integ.cnv.default_manufacturer', name: 'CNV NSX mặc định', description: '', category: 'integ.cnv', module: 'integ-nhanhvn',datatype:'number', _value: '1'},
        {id: 'integ.cnv.default_sale_price', name: 'CNV Bảng giá mặc định', description: '', category: 'integ.cnv', module: 'integ-nhanhvn',datatype:'number', _value: '1'},
        {id: 'integ.cnv.default_owner', name: 'CNV Chủ hàng mặc định', description: '', category: 'integ.cnv', module: 'integ-nhanhvn',datatype:'number', _value: '1'},
        {id: 'integ.cnv.default_customer', name: 'CNV Khách hàng mặc định', description: '', category: 'integ.cnv', module: 'integ-nhanhvn',datatype:'number', _value: '1'},
        {id: 'integ.cnv.default_address', name: 'CNV Địa chỉ mặc định', description: '', category: 'integ.cnv', module: 'integ-nhanhvn',datatype:'number', _value: '1'},
        {id: 'integ.cnv.default_warehouse', name: 'CNV kho xuất mặc định', description: '', category: 'integ.cnv', module: 'integ-nhanhvn',datatype:'number', _value: '1'},
        {id: 'integ.cnv.disable_promotion', name: 'Không dùng CTKM của Lilog', description: '', category: 'integ.cnv', module: 'integ-nhanhvn',datatype:'string', _value: 'false'},
        {id: 'integ.cnv.client', name: 'CNV Client', description: '', category: 'integ.cnv', module: 'integ-nhanhvn',datatype:'string', _value: 'nhanhvn'},
        {id: 'integ.cnv.inventory_warehouse', name: 'CNV Warehouses', description: 'Danh sách kho lấy số tồn', category: 'integ.cnv', module: 'integ-nhanhvn',datatype:'array_int', _value: '1'},
    ]
    for(let setting of settings){
        await Setting.write(setting, {write_only: true});
    }
    for(let e of enums){
        await Enum.write(e, {write_only: true});
    }
}

const providers = require('template-core/services/providers');
providers.register_file(path.resolve(__dirname, './cnv'));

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
        const token = await client.get_access_token(req.query.code);
        if (token){
            //update
            const provider = await ServiceProvider.findById(req.params.id);
            const conf = provider.config;
            conf.accessToken = token.access_token;
            conf.refreshToken = token.refresh_token;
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
root.router.get("/:id/webhook", async function(req, res, next){
    try {
        req.core.logger.info({body: req.body, query: req.query}, 'cnv webhook');
        res.send(req.query['hub.challenge']);
    } catch (error) {
        req.core.logger.error({stack: error.stack, category: 'integ-cnv.error'}, error.message);
        res.status(400).send('ERR: ' + error.message);
    }
})
root.router.post("/:id/webhook", async function(req, res, next){
    try {
        req.core.logger.info({body: req.body}, 'cnv webhook');
        const ServiceProvider = req.db.getModel('sys.service.provider');
        const client = await ServiceProvider.get_provider(req.params.id);
        if (client.check_webhook(req.body, req)){
            const Order = req.db.getModel('cnv.sale.order');
            await Order.handle_webhook(req.body, client);
        }
        res.send("OK")
    } catch (error) {
        req.core.logger.error({stack: error.stack, category: 'integ-cnv.error'}, error.message);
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
            res.render(`integ-cnv:${view}`, Object.assign({}, req.params));
        } catch (error) {
            next(error);
        }
    }
}

const modProduct = require('../product');
modProduct.nav.register([{
    parent: 'product-integ', id: 'integ-cnv-product', url: 'integ-cnv-product', text: 'CNV - Sản phẩm', p: p.MANAGE
}]);
root.router.use("/product", function(req, res, next){
    res.locals.moduleNavigations = modProduct.nav.build(req);
    res.locals.moduleName = modProduct.name;
    next();
})
rt.get('integ-cnv-product', '/product/list', get({folder: '.', file: 'products', auth: [p.MANAGE]}));


//Module sale
const modSale = require('../sale');
modSale.nav.register([
    {parent: 'sale-integ', id: 'integ-cnv-customers', url: 'integ-cnv-sale', text: 'CNV - Đơn hàng', p: p.MANAGE},
]);
root.router.use("/sale", function(req, res, next){
    res.locals.moduleNavigations = modSale.nav.build(req);
    res.locals.moduleName = modSale.name;
    next();
});
rt.get('integ-cnv-sale', '/sale/orders', get({folder: '.', file: 'orders', auth: [p.MANAGE]}));

rt.build(root.router);

module.exports = root;