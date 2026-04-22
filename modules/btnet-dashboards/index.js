const core = require('template-core'),
    NavigationBuilder = core.NavigationBuilder,
    RouteBuilder = core.RouteBuilder;

const p = require('./auth');

const root = {
    id: 'btnet-dashboards',
    prefix: "/admin/btnet-dashboards",
    name: 'BTNET Dashboards',
    permissions: p,
    startpage: 'btd-home',
    router: core.Router(),
    models: [
        'btd.member.monthly',
        'btd.member.geo',
        'btd.gt.monthly',
        'btd.dms.visits',
        'btd.target.monthly',
        'btd.member.channel.monthly',
    ],
};

root.install = async function(db){
    const log = db.app.logger;
    try {
        await require('./seed-group3')(db);
    } catch (e) {
        log.error({err: e && e.message, stack: e && e.stack}, 'btnet-dashboards seed-group3 failed');
    }
    try {
        await require('./seed-toan-kenh')(db);
    } catch (e) {
        log.error({err: e && e.message, stack: e && e.stack}, 'btnet-dashboards seed-toan-kenh failed');
    }
};

root.init = function(app){
    //không gọi install ở đây được vì module này đăng ký trước module report, mà dashboard cần model của report. Nếu gọi install ở đây sẽ bị lỗi vì model chưa được register.
    //root.install(app.db);
};

const nav = new NavigationBuilder();
const rt = new RouteBuilder(root.prefix);

root.build_menu = async function(req){
    try {
        const Dashboard = req.db.getModel('rp.dashboard');
        const all = await Dashboard.search([], {orderBy: 'id asc'});
        const dashboards = all.filter(d => d.options && d.options.btnet === true);
        const pages = nav.pages.concat(dashboards.map(d => ({
            parent: 'btd-group',
            id: 'btd-dashboard-' + d.id,
            url: 'rp-dashboard-id',
            params: {id: d.id, module: root.id},
            text: d.name,
            p: p.VIEW,
        })));
        return nav.build_pages(pages, req);
    } catch (error) {
        return nav.build_pages(nav.pages, req);
    }
};

root.router.use(core.auth.authenticated);
root.router.use(async function(req, res, next){
    res.locals.moduleNavigations = await root.build_menu(req);
    res.locals.moduleName = root.name;
    next();
});

rt.get('btd-map-key', '/map-key', async function(req, res, next){
    try {
        req.required(p.VIEW);
        const Setting = req.db.getModel('res.setting');
        let key = '';
        try {
            key = await Setting.readStr('goong.maptiles_key') || '';
        } catch (e) {
            req.core.logger.warn({err: e.message, setting: 'goong.maptiles_key', request_id: req.id}, 'failed to read map-tiles key, returning empty');
        }
        res.json({ key });
    } catch (error) {
        next(error);
    }
});

rt.get('btd-home', '/', async function(req, res, next){
    try {
        req.required(p.VIEW);
        const Dashboard = req.db.getModel('rp.dashboard', {user: req.user});
        const all = await Dashboard.search([], {orderBy: 'id asc'});
        const target = all.find(d => d.options && d.options.code === 'btnet-members');
        if (target){
            return res.redirect('/admin/report/dashboard/' + target.id + '?module=' + root.id);
        }
        return res.redirect('/admin/report');
    } catch (error) {
        next(error);
    }
});

rt.build(root.router);

nav.register([
    {parent: 'root', id: 'btd-group', url: "#", text: 'Dashboards BTNET', p: p.VIEW},
]);

module.exports = root;
