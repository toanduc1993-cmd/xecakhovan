const core = require('template-core'),
    NavigationBuilder = core.NavigationBuilder,
    RouteBuilder = core.RouteBuilder;

const p = require('./auth');

const root = {
    id: 'dashboard',
    prefix: '/admin/dashboard',
    name: 'Dashboard',
    permissions: p,
    startpage: 'dashboard-home',
    router: core.Router(),
    models: [],
};

root.init = function(app){
};

const nav = new NavigationBuilder();
const rt = new RouteBuilder(root.prefix);

root.build_menu = async function(req){
    return nav.build_pages(nav.pages, req);
};

root.router.use(core.auth.authenticated);
root.router.use(async function(req, res, next){
    res.locals.moduleNavigations = await root.build_menu(req);
    res.locals.moduleName = root.name;
    next();
});

rt.get('dashboard-home', '/', async function(req, res, next){
    try {
        req.required(p.VIEW);
        res.render('dashboard:home', {
            module_id: root.id,
        });
    } catch (error) {
        next(error);
    }
});

rt.get('dashboard-instock', '/instock-dashboard', async function(req, res, next){
    try {
        req.required(p.VIEW);
        res.render('dashboard:instock_dashboard', {
            title: 'Dashboard kiểm soát tồn tổng kho',
        });
    } catch (error) {
        next(error);
    }
});

rt.get('dashboard-analysis', '/analysis-dashboard', async function(req, res, next){
    try {
        req.required(p.VIEW);
        res.render('dashboard:analysis_dashboard', {
            title: 'Báo cáo phân tích tồn kho theo giá trị',
        });
    } catch (error) {
        next(error);
    }
});

rt.build(root.router);

nav.register([
    {parent: 'root', id: 'dashboard-group', url: '#', text: 'Dashboard', p: p.VIEW, children: [
        {text: 'Tổng quan', id: 'dashboard-home', url: 'dashboard-home', p: p.VIEW},
        {text: 'Dashboard tồn kho', id: 'dashboard-instock', url: 'dashboard-instock', p: p.VIEW},
        {text: 'Báo cáo phân tích tồn kho theo giá trị', id: 'dashboard-analysis', url: 'dashboard-analysis', p: p.VIEW},
    ]},
]);

module.exports = root;
