const core = require('template-core'),
    NavigationBuilder = core.NavigationBuilder,
    RouteBuilder = core.RouteBuilder;

const { AppError } = require('template-core/errors');
var root = {
    id: 'combogao-fe-only',
    icon: 'fa fa-store-alt ',
    prefix: "/",
    name: 'Combo gạo FE',
    router: core.Router(),
    models: []
};
root.install = async function (db) {
}
root.init = function (app) {
}
var rt = new RouteBuilder(root.prefix);
// root.router.use(async function(req, res, next){
//     res.locals.moduleNavigations = nav.build_pages(nav.pages, req);
//     res.locals.moduleName = root.name;
//     next();    
// });

function get(opts) {
    return function (req, res, next) {
        try {
            req.required(...opts.auth);
            let view;
            if (opts.folder === undefined || opts.folder == '.') {
                view = opts.file;
            } else {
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

rt.get('cbg-fe', '/', async function (req, res, next) {
    try {
        const Setting = req.db.getModel('res.setting');
        const oaurl = await Setting.readStr('cbg.zalo-oa.url', '#');
        const ttsitekey = await Setting.readStr('cbg.turnstile.sitekey', '');
        const cfBeacon = await Setting.readStr('cbg.cf-beacon', '');
        res.render(`combogao:register`, {
            turnstileKey: ttsitekey,
            oaurl,
            cfBeacon,
        });
    } catch (error) {
        next(error);
    }
});

rt.build(root.router);

module.exports = root;