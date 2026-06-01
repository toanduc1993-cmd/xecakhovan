const core = require('template-core'),
    NavigationBuilder = core.NavigationBuilder,
    RouteBuilder = core.RouteBuilder;

const p = require('./auth');
const { DEFAULT_SETTINGS } = require('./lib/settings');

/**
 * Module "Quản lý tuyến" (DMS — đi tuyến).
 *
 * - id: route · prefix web: /admin/route · namespace model: rt.*
 * - Khuôn mẫu: modules/btnet/ (index.js, auth.js, models/, views/).
 * - models[] được nạp bởi core/module.js (require modules/route/models/<name>).
 *   rt.tombstone (nhật ký xoá) + rt.mobile (service không bảng) phục vụ sync (E-BE-3).
 */
const root = {
    id: 'route',
    prefix: '/admin/route',
    name: 'Quản lý tuyến',
    permissions: p,
    startpage: 'rt-route',
    router: core.Router(),
    models: [
        'rt.route',
        'rt.route.line',
        'rt.route.assignment',
        'rt.visit',
        'rt.visit.step',
        'rt.attendance',
        'rt.track',
        'rt.offroute',
        'rt.customer.draft',
        'rt.survey',
        'rt.survey.answer',
        'rt.alert',
        'rt.tombstone',
        'rt.mobile',
    ],
};

/**
 * Quy tắc đi tuyến (T-BE-2.6) — đăng ký vào res.setting (category 'route').
 * Default định nghĩa ở lib/settings.js; đọc qua read_to_object('route') / readInt / readBool.
 */
root.install = async function (db) {
    const Setting = db.getModel('res.setting');
    for (const s of DEFAULT_SETTINGS) {
        await Setting.write(
            { id: s.id, name: s.name, description: '', category: 'route', module: 'route', datatype: s.datatype, _value: s._value },
            { write_only: true }
        );
    }
};

root.init = function (app) {
    root.install(app.db);
};

const nav = new NavigationBuilder();
const rt = new RouteBuilder(root.prefix);

root.build_menu = function (req) {
    return nav.build_pages(nav.pages, req);
};

root.router.use(core.auth.authenticated);
root.router.use(function (req, res, next) {
    res.locals.moduleNavigations = root.build_menu(req);
    res.locals.moduleName = root.name;
    next();
});

function get(opts) {
    return function (req, res, next) {
        try {
            req.required(...opts.auth);
            const view = opts.folder === '.' ? opts.file : `${opts.folder}/${opts.file}`;
            res.render(`route:${view}`, Object.assign({}, req.params, {
                is_manager: req.allowTo(p.MANAGE),
            }));
        } catch (error) {
            next(error);
        }
    };
}

rt.get('rt-route', '/', get({ folder: '.', file: 'route-list', auth: [p.VIEW] }));
rt.build(root.router);

nav.register([
    { parent: 'root', id: 'rt-route', url: 'rt-route', text: 'Tuyến viếng thăm', p: p.VIEW },
]);

module.exports = root;
