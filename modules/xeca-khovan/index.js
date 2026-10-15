const path = require('path');
const core = require('template-core'),
    NavigationBuilder = core.NavigationBuilder,
    RouteBuilder = core.RouteBuilder;
const providers = require('template-core/services/providers');
const tokhai = require('./lib/tokhai');
const p = require('./auth');
const worker = require('./worker');
const {KvError} = require('./lib/errors');
const {ValidationError} = require('./lib/validators');
const sm = require('./lib/state-machine');
const {ensureRoles, migrateLegacyGrants, legacyRolesInUse} = require('./lib/roles');

/**
 * Module XECA Kho vận (ADR XK-0001..0005). Nghiệp vụ luồng 20 bước BTCOM → đối tác trung chuyển → VNPOST.
 * Thứ tự model quan trọng: kv.trip trước kv.request (quan hệ trip), kv.request trước line/checkpoint.
 */
const root = {
    id: 'xeca-khovan',
    icon: 'fa fa-truck-loading',
    prefix: '/admin/xeca-khovan',
    name: 'XECA Kho vận',
    permissions: p,
    startpage: 'kv-requests',
    router: core.Router(),
    models: [
        'kv.hub',
        'kv.hub.user',
        'kv.trip',
        'kv.request',
        'kv.request.line',
        'kv.checkpoint',
        'kv.checkpoint.line',
        'kv.outbox',
        'kv.inbox',
        'kv.device',
        'kv.notice',
    ],
};

root.install = async function(db){
    const Setting = db.getModel('res.setting');
    const settings = [
        {id: 'xeca-khovan.telegram.ops_group', name: 'Chat ID nhóm Telegram vận hành', description: 'Nhóm nhận tin — gửi qua provider xeca-khovan.telegram.provider', _value: '-'},
        {id: 'xeca-khovan.owner.default', name: 'Mã chủ hàng mặc định', description: 'Khi yêu cầu nguồn không gửi owner_code', _value: 'BTCOM'},
        {id: 'xeca-khovan.lilog.provider', name: 'Service Provider gửi sự kiện về Lilog BTCOM', description: 'ID bản ghi System → Service Providers (class xeca-lilog-btcom)', _value: 'xeca-lilog-btcom'},
        {id: 'xeca-khovan.telegram.provider', name: 'Service Provider Telegram', description: 'ID bản ghi System → Service Providers (class telegram)', _value: 'telegram'},
        {id: 'xeca-khovan.fcm.provider', name: 'Service Provider thông báo app (FCM)', description: 'ID bản ghi System → Service Providers (class xeca-fcm)', _value: 'xeca-fcm'},
        {id: 'xeca-khovan.public_url', name: 'Địa chỉ web XECA Kho vận', description: 'Vd https://khovan.xeca.vn (không có / cuối) — ghép URL ảnh đầy đủ trong sự kiện gửi Lilog', _value: '-'},
        {id: 'xeca-khovan.notify.backup.xeca', name: 'Người dự phòng — tài xế XECA', description: 'Username (cách nhau dấu phẩy) nhận push khi tài xế XECA chưa xem việc sau 15 phút (URD 8.2)', _value: '-'},
        {id: 'xeca-khovan.notify.backup.3pl', name: 'Người dự phòng — tài xế đối tác', description: 'Username (cách nhau dấu phẩy) nhận push khi tài xế đối tác chưa xem việc sau 15 phút (URD 8.2)', _value: '-'},
    ];
    for (const s of settings.concat(tokhai.settingDefs())){
        await Setting.write(Object.assign({category: 'xeca-khovan', module: 'xeca-khovan', datatype: 'string'}, s), {write_only: true});
    }
    await ensureToKhaiTemplate(db);
    // Quyền theo bước (ADR XK-0009): chuyển quyền cũ trên mọi role TRƯỚC, rồi tạo/bổ sung role mặc định (SPEC §8b).
    for (const r of await migrateLegacyGrants(db.pool)){
        db.app.logger.info({role: r.name, from: r.from, to: r.to}, 'xeca-khovan: chuyển quyền cũ sang quyền theo bước');
    }
    const created = await ensureRoles(db.pool);
    for (const r of created.filter(x => x.status !== 'exists')){
        db.app.logger.info({role: r.name, status: r.status}, 'xeca-khovan: role mặc định');
    }
    for (const r of await legacyRolesInUse(db.pool)){
        db.app.logger.warn({role: r.name, users: r.users},
            'xeca-khovan: role cũ chỉ có kv_driver không còn thao tác được — chuyển người dùng sang "XECA - Tài xế XECA" hoặc "XECA - Tài xế đối tác"');
    }
    // Bản ghi provider mặc định ở mode 'log' (chưa gửi thật) — đổi sang 'http' + url/token trên UI khi
    // phía Lilog sẵn sàng. Không ghi đè nếu đã có (cấu hình đã mã hoá do người vận hành nhập).
    if (db.hasModel('sys.service.provider')){
        const SP = db.getModel('sys.service.provider');
        const exist = await db.pool.query('SELECT 1 FROM sys_service_provider WHERE id = $1', ['xeca-lilog-btcom']);
        if (exist.rowCount === 0){
            await SP.write({id: 'xeca-lilog-btcom', provider_class: 'xeca-lilog-btcom',
                name: 'XECA Kho vận → Lilog BTCOM', config: {mode: 'log', url: '', token: '', timeoutMs: 10000}});
        }
        // FCM: mode 'log' tới khi dán service account của Firebase project + đổi mode 'fcm' trên UI.
        const fcm = await db.pool.query('SELECT 1 FROM sys_service_provider WHERE id = $1', ['xeca-fcm']);
        if (fcm.rowCount === 0){
            await SP.write({id: 'xeca-fcm', provider_class: 'xeca-fcm', name: 'XECA Kho vận → FCM (app tài xế)',
                config: {mode: 'log', service_account: ''}});
        }
    }
};

/**
 * Mẫu in "Tờ khai gửi hàng hóa" (SPEC §6.4): danh mục + bản ghi res_printable trỏ tới mẫu mặc định của module.
 * Chỉ tạo khi CHƯA có mẫu nào của danh mục — không đè mẫu người dùng đã sửa (Cài đặt hệ thống → Mẫu In).
 */
async function ensureToKhaiTemplate(db){
    const Enum = db.getModel('res.enum');
    await Enum.write({id: tokhai.PRINT_CATEGORY, name: 'XECA - Tờ khai gửi hàng hóa', module: 'xeca-khovan',
        category: Enum.categories.PRINTABLE, evalue: tokhai.PRINT_CATEGORY, description: 'In tại b9 (Luật Đường bộ 2024 Điều 68)'},
    {write_only: true});
    const exist = await db.pool.query('SELECT 1 FROM res_printable WHERE category = $1 LIMIT 1', [tokhai.PRINT_CATEGORY]);
    if (exist.rowCount) return;
    const tpl = require('./print-templates/to-khai');
    await db.getModel('res.printable').write({
        name: tpl.NAME, template: path.relative(process.cwd(), tpl.FILE), sheet: 0, module: 'xeca-khovan',
        model: 'kv.request', category: tokhai.PRINT_CATEGORY,
        // Cột JSON: truyền chuỗi (pg đổi mảng JS thành mảng Postgres).
        definition: JSON.stringify(tpl.DEFINITION), read_options: JSON.stringify({}),
    });
    db.app.logger.info({category: tokhai.PRINT_CATEGORY}, 'xeca-khovan: đã tạo mẫu in tờ khai gửi hàng mặc định');
}

providers.register_file(path.resolve(__dirname, './providers/lilog-btcom'));
providers.register_file(path.resolve(__dirname, './providers/fcm'));

const nav = new NavigationBuilder();
const rt = new RouteBuilder(root.prefix);
root.nav = nav;
root.router.use(core.auth.authenticated);
root.router.use(async function(req, res, next){
    res.locals.moduleNavigations = nav.build(req);
    res.locals.moduleName = root.name;
    next();
});

function render(view, perm){
    return function(req, res, next){
        try {
            req.required(perm);
            res.locals.kv = {statusText: sm.STATUS_TEXT};
            res.render(`xeca-khovan:${view}`);
        } catch (e){
            next(e);
        }
    };
}

/** JSON endpoint cho web vận hành: trả kèm error.details (endpoint chung của Lilog bỏ mất details). */
function jsonCall(method){
    return async function(req, res){
        try {
            req.required(p.VIEW);
            const Request = req.db.getModel('kv.request', {user: req.user});
            const args = Array.isArray(req.body && req.body.args) ? req.body.args : [];
            const result = await Request[method](...args);
            res.json({ok: true, result});
        } catch (e){
            const known = e instanceof KvError || e instanceof ValidationError;
            if (!known) req.core.logger.error({err: e.message, method}, 'xeca-khovan api error');
            res.json({ok: false, code: e.code || 'ERROR', message: e.message, details: e.details || []});
        }
    };
}

rt.get('kv-requests', '/', render('requests', p.VIEW));
rt.get('kv-request', '/request', render('request', p.VIEW));
rt.get('kv-trips', '/trips', render('trips', p.VIEW));
rt.get('kv-hubs', '/hubs', render('hubs', p.MANAGE));
rt.post('kv-api-detail', '/api/detail', jsonCall('detail'));
rt.post('kv-api-act', '/api/act', jsonCall('act'));
rt.build(root.router);

nav.register([
    {parent: 'root', id: 'kv-requests', url: 'kv-requests', text: 'Yêu cầu vận chuyển', p: p.VIEW},
    {parent: 'root', id: 'kv-trips', url: 'kv-trips', text: 'Chuyến giao bưu điện', p: p.VIEW},
    {parent: 'root', id: 'kv-hubs', url: 'kv-hubs', text: 'Kho trung chuyển', p: p.MANAGE},
]);

root.init = function(app){
    worker.listen(app.db);
    root.install(app.db).catch(err => app.logger.error({err: err.message}, 'xeca-khovan install failed'));
};

module.exports = root;
