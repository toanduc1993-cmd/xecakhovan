const core = require('template-core'), 
    NavigationBuilder = core.NavigationBuilder,
    RouteBuilder = core.RouteBuilder;

const p = require('./auth');
var root = {
    id: 'combogao',
    icon: 'fa fa-store-alt ',
    prefix: "/admin/combogao",
    name: 'Combo gạo',
    permissions: p,
    startpage: 'cbg-registers',
    router: core.Router(),
    models: [
        'cbg.voucher',
        'cbg.pos',
        'cbg.register',
    ]
};
root.install = async function(db){
    const Setting = db.getModel('res.setting');
    const Enum = db.getModel('res.enum');
    const enums = [
        //{id: 'btc.order.seq',name: 'Mã Btcom Combo Order',module: 'btcombo',category: Enum.categories.SEQUENCE,evalue: 'btc.order',description: ""},
    ]
    const settings = [
        {id: 'cbg.turnstile.sitekey', name: 'Combo gao: Turnstile site key', description: '', category: 'cbg', module: 'cbg', datatype:'string', _value: '0'},
        {id: 'cbg.turnstile.secretkey', name: 'Combo gao: Turnstile secret key', description: '', category: 'cbg', module: 'cbg', datatype:'string', _value: '0'},
        {id: 'cbg.cf-beacon', name: 'Combo gao: CF beacon', description: 'Cloudflare web analytics', category: 'cbg', module: 'cbg', datatype:'string', _value: '0'},
        {id: 'cbg.zalo-oa.url', name: 'Combo gao: Zalo OA Url', description: '', category: 'cbg', module: 'cbg', datatype:'string', _value: '#'},
        {id: 'cbg.sms.provider', name: 'Combo gao: SMS provider', description: '', category: 'cbg', module: 'cbg', datatype:'string', _value: '0'},
        {id: 'cbg.sms.template', name: 'Combo gao: SMS template', description: '', category: 'cbg', module: 'cbg', datatype:'string', _value: '<%=otp%>'},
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
}
/**
 * TODO: navigation are currently shared among all instances
 */
var nav = new NavigationBuilder();
var rt = new RouteBuilder(root.prefix);
root.router.use(core.auth.authenticated);
root.router.use(async function(req, res, next){
    res.locals.moduleNavigations = nav.build_pages(nav.pages, req);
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
            res.render(`combogao:${view}`, Object.assign({
                recordId: req.query.id
            }, req.params));
        } catch (error) {
            next(error);
        }
    }
}

const controller = require('./controller');
rt.get('cbg-vouchers', '/vouchers', get({file: 'vouchers', auth: [p.MANAGE]}));
rt.get('cbg-pos', '/pos', get({file: 'pos', auth: [p.MANAGE]}));
rt.get('cbg-registers', '/registers', get({file: 'registers', auth: [p.MANAGE]}));
rt.get('cbg-import', '/import', controller.import);

rt.build(root.router);
nav.register([
    {parent: 'root', id: 'cbg-registers', url: "cbg-registers", text: 'Đăng ký dự thưởng', p: p.VIEW},
    {parent: 'root', id: 'cbg-vouchers', url: "cbg-vouchers", text: 'Mã dự thưởng', p: p.MANAGE},
    {parent: 'root', id: 'cbg-pos', url: "cbg-pos", text: 'Điểm bán', p: p.MANAGE},
])

module.exports = root;