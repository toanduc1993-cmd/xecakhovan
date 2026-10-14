const path = require('path');
const core = require('template-core'),
    NavigationBuilder = core.NavigationBuilder,
    RouteBuilder = core.RouteBuilder;
const rateLimit = require('express-rate-limit');

const loginRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { ok: false, message: 'Quá nhiều lần đăng nhập. Vui lòng thử lại sau 15 phút.' },
});

const p = require('./auth');
const {canUseAdminWeb, adminWebDeniedMessage} = require('./models/user');
var root = {
    id: 'system',
    icon: 'fa fa-chess-king',
    prefix: "/system",
    name: 'Hệ thống',
    permissions: p,
    startpage: 'admin-dashboard',
    router: core.Router(),
    models: [
        'role', 'user', 'sys.schedule', 'res.notes', 
        'sys.notification',
        'sys.follow',
        'user.preference',
        'sys.hashtag',
        'sys.service.provider',
    ]
};

/**
 * TODO: navigation are currently shared among all instances
 */

var nav = new NavigationBuilder();
root.nav = nav;
const home = require('./home');

let public = new RouteBuilder(root.prefix);
public.get("login", "/login", home.login);
public.post("login-post", "/login", [loginRateLimit, home.processLogin]);
public.get("logout", "/logout", home.logout);

public.build(root.router);

var rt = new RouteBuilder(root.prefix);
root.router.use(core.auth.authenticated);
root.router.use(function(req, res, next){
    // Lớp chặn thứ 2 (defense in depth) sau home.processLogin: tài khoản ngoài kênh quản trị
    // (member, sso) không được vào BẤT KỲ route /system nào — kể cả /model/* (đọc/ghi model
    // qua grid quản trị).
    if (!canUseAdminWeb(req.user.account_type)){
        const err = new Error(adminWebDeniedMessage(req.user.account_type));
        err.status = 403;
        return next(err);
    }
    if (req.user.is_external && !req.path.match("/model/")){
        return res.redirect(req._url("portal-home"));
    }
    res.locals.moduleNavigations = nav.build(req);
    res.locals.moduleName = 'System';
    next();    
})

const multer = require('multer');
const storage = multer.diskStorage({
    destination: "/tmp/multer",
})
// XECA: tên file từ trình duyệt là UTF-8 — mặc định latin1 của multer làm hỏng tiếng Việt
const upload = multer({ storage, defParamCharset: 'utf8' });

const common = require('./common');
rt.post('common-model-search', '/model/search', common.search);
rt.post('common-model-write', '/model/write', common.write);
rt.post('common-model-read', '/model/read', common.read);
rt.post('common-model-export', '/model/export', common.export);
rt.post('common-model-delete', '/model/delete', common.delete);
rt.post('common-model-execute', '/model/execute', common.execute);
rt.get('common-model-print', '/model/print', common.print);
rt.post('common-model-print-post', '/model/print', common.print_post);
rt.get('common-event-subscribe', '/event/subscribe', common.subscribe);
rt.post('common-import-preview', '/import/preview', [upload.single('file'), common.import_preview]);
rt.post('common-import', '/import', common.import);
rt.post('common-read-file', '/import/read', [upload.single('file'), common.read_file]);
rt.post('common-upload', '/upload', [upload.single('file'), common.upload]);
rt.post('common-export-excel', '/export-excel', common.export_excel);
rt.post('common-check-permission', '/check-permission', common.check_permision);
rt.get('common-docs', '/docs/:folder/:file', common.docs);

const user = require('./users');
rt.register('admin-users', '/users', rt.GET, user.list);
rt.register('admin-roles', '/roles', rt.GET, user.roles);
rt.register('event-acl-changed', '/event/acl-changed', rt.POST, user.aclChanged);
rt.register('user-my-profile', '/my-profile', rt.POST, user.myprofile);
rt.register('user-profile', '/profile', rt.GET, user.profile);
rt.register('user-update-profile', '/profile', rt.POST, user.updateProfile);
rt.register('user-update-my-password', '/profile/password', rt.POST, user.updateMyPassword);

const settings = require('./settings');
root.add_dashboard_app = function(app){
    settings.dashboard_apps.push(app);
}
rt.register('admin-dashboard', '/', rt.GET, settings.home);
rt.register('admin-about', '/about', rt.GET, settings.info);
rt.register('admin-settings', '/settings', rt.GET | rt.POST, settings.settings);
rt.register('admin-settings-tech', '/settings/tech', rt.GET, settings.settings_tech);

const resources = require('./resources');
rt.register('res-printable', '/res/print-template', rt.GET, resources.printable);
rt.register('res-printable-save', '/res/print-template', rt.POST, [upload.single('file'), resources.printable_save]);
rt.get('res-printable-template', '/res/printable/template', resources.get_print_template);
rt.register('res-party', '/res/party', rt.GET, resources.party);
rt.get('res-quicksearch', '/res/quicksearch', resources.quick_search);

const elfinder = require('./elfinder');
// XECA (ADR XK-0007): elFinder chỉ làm việc với đĩa local — tắt khi file lưu ở object storage
async function elfinderGuard(req, res, next){
    try {
        if (await req.db.app.storage.isRemote()){
            return res.status(409).json({error: 'Trình quản lý file tắt khi lưu trữ ngoài (object storage)'});
        }
        next();
    } catch (e) {
        next(e);
    }
}
rt.get('fileman', '/fileman', [elfinderGuard, elfinder.fm]);
rt.get('fileman-mce', '/fileman-mce', [elfinderGuard, elfinder.fm_mce]);
const elFinder = require("./elfinder-connector");

const roots = [
    {
        driver: elFinder.LocalFileStorage,
        tmbURL: "/system/elconnector",
        URL: "/content/",
        path: path.resolve(__dirname + "/../../public/content"),
        permissions: { read:1, write: 1, lock: 0 }
    }
];
root.router.use( "/elconnector", elfinderGuard, elFinder( roots ) );

const schedule = require('./schedule');
rt.register('sys-schedule', '/schedule', rt.GET, schedule.list);
rt.register('sys-sequence', '/sequence', rt.GET, schedule.sequence);
const logs = require('./logs');
rt.get('sys-log', '/logs', logs.list);
rt.get('sys-import', '/import', user.import);

const controller = require('./controller');
rt.get('sys-my-notification', '/my/notifications', controller.notifications);

const fs = require('fs');
rt.get('sys-get', '/:folder/:file', function(req, res, next){
    try {
        req.required('sys_manage', 'sys_' + req.params.folder, `sys_${req.params.folder}_${req.params.file}`);
        let file = path.join(__dirname, 'views', req.params.folder, req.params.file + '.pug');
        if (!fs.existsSync(file)){
            var e = new Error('Not Found');
            e.code = 404;
            throw e;
        }
        res.render(`system:${req.params.folder}/${req.params.file}`);
    } catch (error) {
        next(error);
    }
});

rt.build(root.router);

const providers = require('template-core/services/providers');
providers.register_file(path.resolve(__dirname, './providers/fpt-sms'));
providers.register_file(path.resolve(__dirname, './providers/fpt-zns'));
providers.register_file(path.resolve(__dirname, './providers/mattermost'));
providers.register_file(path.resolve(__dirname, './providers/telegram'));
providers.register_file(path.resolve(__dirname, './providers/meinvoice'));
providers.register_file(path.resolve(__dirname, './providers/minio'));
providers.register_file(path.resolve(__dirname, './providers/object-storage')); // XECA (ADR XK-0007): lưu file GCS/S3/MinIO
providers.register_file(path.resolve(__dirname, './providers/btcom26')); // C3 — tồn kho VNPOST

root.init = function(app){
    schedule.run(app);
}

nav.register([
    { 
        parent: 'root', 
        id: 'system-users',
        url: '#', 
        text: 'Users & Roles', 
        icon: "icon-settings", 
        p: p.MANAGE_USER,
        children: [
            {url: 'admin-users', text: 'Users', p: p.MANAGE_USER},
            {url: 'admin-roles', text: 'Roles', p: p.SETTING_ROLES},
            {url: 'res-party', text: 'Parties', p: p.MANAGER},
        ]
    },
    {parent: 'root', id: 'system-schedule', url: 'sys-schedule', text: 'Scheduled tasks', p: p.MANAGE_SCHEDULE_TASKS},
    {parent: 'root', id: 'system-settings', url: '#', text: 'Settings', p: p.SETTINGS},
    {parent: 'system-settings', id: 'system-settings-general', url: 'admin-settings', text: 'Chung', p: p.SETTINGS},
    {parent: 'system-settings', id: 'system-sequence', url: 'sys-sequence', text: 'Sequence', p: p.MANAGE_SEQUENCE},
    {parent: 'system-settings', id: 'system-print-template', url: 'res-printable', text: 'Mẫu In', p: p.MANAGE_PRINT_TEMPLATE},
    {parent: 'system-settings', id: 'system-setting-tech', url: 'admin-settings-tech', text: 'Technical', p: p.MANAGER},
    {parent: 'system-settings', id: 'system-setting-enum', url: 'sys-get', params: {folder: 'settings', file: 'enum'}, text: 'Technical - Enum', p: p.MANAGER},
    {parent: 'system-settings', id: 'system-setting-provider', url: 'sys-get', params: {folder: 'settings', file: 'providers'}, text: 'Service Providers', p: p.MANAGER},
    {parent: 'root', id: 'system-logs', url: 'sys-log', text: 'Logs', p: p.MANAGER},
])

module.exports = root;