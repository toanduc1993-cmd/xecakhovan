const core = require('template-core'), 
    NavigationBuilder = core.NavigationBuilder,
    RouteBuilder = core.RouteBuilder;

const p = require('./auth');
var root = {
    id: 'inquiry',
    icon: 'fa fa-info',
    prefix: "/admin/inquiry",
    name: 'Hỏi Hàng',
    permissions: p,
    startpage: 'inq-list',
    router: core.Router(),
    models: [
        'inq.inquiry',
        'inq.inquiry.line',
        'inq.product.price',
        'inq.inquiry.line.product',
        'inq.inquiry.quote',
        'inq.supplier',
    ]
};
root.install = async function(db){
    const Setting = db.getModel('res.setting');
    const Enum = db.getModel('res.enum');
    const enums = [
        {id: 'inq.inquiry.seq',name: 'Mã inquiry',module: 'inquiry',category: Enum.categories.SEQUENCE,evalue: 'inq.inquiry',description: ""},
    ]
    const settings = [
        //{id: 'pu.default_vat', name: 'VAT mặc định (%)', description: '', category: 'pu.default', module: 'pu',datatype:'number', _value: '10'},
    ]
    for(let setting of settings){
        await Setting.write(setting, {write_only: true});
    }
    for(let e of enums){
        await Enum.write(e, {write_only: true});
    }
}
root.init = function(app){
    root.install(app.db);
    app.db.subscribe('inq.inquiry:micro_update');
}
/**
 * TODO: navigation are currently shared among all instances
 */
var nav = new NavigationBuilder();
var rt = new RouteBuilder(root.prefix);
root.router.use(core.auth.authenticated);
root.router.use(async function(req, res, next){
    //load dynamic menu
    try {
        const Report = req.db.getModel('rp.basic');
        let reports = await Report.search([['group_label', '=', 'INQ']], {orderBy: 'display_index DESC'});
        let pages = nav.pages.concat(reports.map(r => {
            return {
                parent: 'inq-report', text: r.name, id: 'inq-report' + r.id, url: 'inq-get', params: {folder: 'report', file: 'view', id: r.id}
            }
        }))
        res.locals.moduleNavigations = nav.build_pages(pages, req);
    } catch (error) {
        req.core && req.core.logger && req.core.logger.warn({err: error.message, module: 'inquiry'}, 'nav pages load failed');
    }
    res.locals.moduleName = root.name;
    next();    
});

function get(opts) {
    return function (req, res, next) {
        try {
            req.required(...opts.auth);
            let view;
            if (opts.folder === undefined || opts.folder == '.'){
                view = opts.file;
            }else{
                view = `${opts.folder}/${opts.file}`;
            }
            res.render(`inquiry:${view}`, Object.assign({
                recordId: req.query.id
            }, req.params));
        } catch (error) {
            next(error);
        }
    }
}

const controller = require('./controller');
rt.get('inq-list', '/', get({file: 'inquiries', auth: [p.VIEW]}));
rt.get('inq-form', '/form', get({file: 'form', auth: [p.VIEW]}));
rt.get('inq-price', '/product-prices', get({file: 'prices', auth: [p.VIEW]}));
rt.get('inq-import', '/import', controller.import);
rt.get('inq-supplier', '/supplier', get({file: 'supplier', auth: [p.SUPPLIER]}));

rt.build(root.router);
nav.register([
    {parent: 'root', id: 'inq-list', url: "inq-list", text: 'Danh sách hỏi hàng', p: p.VIEW},
    {parent: 'root', id: 'inq-product-prices', url: "inq-price", text: 'Lịch sử giá', p: p.VIEW},
    {parent: 'root', id: 'inq-supplier', url: "inq-supplier", text: 'Nhà cung cấp tạm', p: p.SUPPLIER},
    {parent: 'root', id: 'inq-report', url: "#", text: 'Báo cáo', children: []},
    {parent: 'root', id: 'inq-setting', url: "#", text: 'Cài đặt', p: p.MANAGE, 
        children: [
        ]
    },
])

module.exports = root;