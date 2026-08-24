/**
 * Module SSO — lilog đóng vai OpenID Provider cho các ứng dụng khác (ADR-0005).
 *
 * Thứ tự route trong file này là một phần của thiết kế, không phải ngẫu nhiên:
 *   1. /sso/oidc/*        — endpoint giao thức, PHẢI mở cho request chưa đăng nhập.
 *   2. /sso/interaction/* — màn login/consent, cũng phải mở (người dùng đang chưa đăng nhập).
 *   3. core.auth.authenticated — từ đây trở xuống mới yêu cầu phiên đăng nhập.
 *   4. /sso/clients/*     — màn quản trị.
 * Đặt core.auth.authenticated lên trên là khoá luôn chính cái cổng đăng nhập.
 */
const core = require('template-core');
const NavigationBuilder = core.NavigationBuilder;
const RouteBuilder = core.RouteBuilder;
const hooks = require('template-core/lib/hooks');
const rateLimit = require('express-rate-limit');

const p = require('./auth');
const providerLib = require('./lib/provider');
const logout = require('./lib/logout');
const interaction = require('./interaction');
const admin = require('./admin');

// Cùng ngưỡng với /system/login (modules/system/index.js): đây là cùng một kho mật khẩu,
// nới lỏng ở đây là mở một cửa hậu để dò mật khẩu mà không chạm vào màn login chính.
const loginRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { ok: false, message: 'Quá nhiều lần đăng nhập. Vui lòng thử lại sau 15 phút.' },
});

const root = {
    id: 'sso',
    icon: 'fa fa-key',
    prefix: '/sso',
    name: 'SSO',
    permissions: p,
    startpage: 'sso-client-list',
    router: core.Router(),
    // Thứ tự theo khoá ngoại: sso.client trước, bảng tham chiếu nó sau.
    models: ['sso.client', 'sso.client.redirect.uri'],
};

const nav = new NavigationBuilder();
root.nav = nav;
nav.register([
    { parent: 'root', id: 'sso-clients', url: 'sso-client-list', text: 'Ứng dụng SSO', p: p.VIEW_CLIENT },
]);

root.init = function (app) {
    interaction.init(app);

    // Listener của provider gắn vào INSTANCE, mà mỗi lần sửa client là một instance mới.
    // Đăng ký qua onBuild để lần dựng nào cũng gắn lại — trước đây chỉ gắn cho instance đầu
    // tiên, nên sau lần sửa client đầu tiên là RP-initiated logout ngừng huỷ session lilog.
    providerLib.onBuild(function (a, provider) { logout.registerProviderHooks(a, provider) });

    // Dựng provider bất đồng bộ (thư viện là ESM). Cho tới khi xong, /sso/oidc trả 503.
    providerLib.start(app);

    // Client nạp tĩnh vào từng instance → phải nghe tín hiệu để MỌI tiến trình cùng nạp lại
    // khi web quản trị đổi danh sách client. Xem lib/provider.CHANNEL.
    providerLib.listen(app);

    logout.listen(app);

    // Đăng xuất khỏi web lilog phải kéo theo đăng xuất khỏi mọi RP. Đi qua hook để
    // modules/system không cần biết module sso có tồn tại hay không.
    hooks.addAction('user.logout', 'sso', function (payload) {
        if (payload && payload.sso_sub) { logout.enqueue(app, payload.sso_sub) }
    });
};

// ── 1. Endpoint giao thức ────────────────────────────────────────────────────────────────
// Express cắt bỏ '/sso/oidc' khỏi req.url trước khi Koa nhìn thấy, nên config.sso.issuer
// PHẢI khai đầy đủ kèm path (kiểm tra ở lib/provider.issuerOf).
root.router.use('/oidc', providerLib.middleware());

// ── 2. Interaction: login / consent (công khai) ──────────────────────────────────────────
const pub = new RouteBuilder(root.prefix);
pub.get('sso-interaction', '/interaction/:uid', interaction.show);
pub.post('sso-interaction-login', '/interaction/:uid/login', [loginRateLimit, interaction.login]);
pub.post('sso-interaction-confirm', '/interaction/:uid/confirm', interaction.confirm);
pub.get('sso-interaction-abort', '/interaction/:uid/abort', interaction.abort);
pub.build(root.router);

// ── 3. Từ đây trở xuống yêu cầu đăng nhập ────────────────────────────────────────────────
root.router.use(core.auth.authenticated);
root.router.use(function (req, res, next) {
    res.locals.moduleNavigations = nav.build(req);
    res.locals.moduleName = root.name;
    next();
});

// ── 4. Quản trị ứng dụng RP ──────────────────────────────────────────────────────────────
const rt = new RouteBuilder(root.prefix);
rt.get('sso-client-list', '/clients', admin.list);
rt.get('sso-client-new', '/clients/new', admin.form);
rt.post('sso-client-new', '/clients/new', admin.save);
rt.get('sso-client-edit', '/clients/:id', admin.form);
rt.post('sso-client-edit', '/clients/:id', admin.save);
rt.post('sso-client-rotate', '/clients/:id/secret', admin.rotate_secret);
rt.post('sso-client-delete', '/clients/:id/delete', admin.remove);
rt.build(root.router);

module.exports = root;
