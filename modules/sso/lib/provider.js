/**
 * Khởi tạo và gắn oidc-provider vào Express.
 *
 * oidc-provider >= v8 là ESM-only còn repo này là CommonJS, nên phải nạp bằng dynamic
 * import() trong hàm async — không require() được. Hệ quả: provider CHƯA sẵn sàng ở thời
 * điểm Express dựng xong route, nên middleware() trả 503 cho tới khi build xong thay vì
 * để request rơi vào `undefined`.
 *
 * Provider kế thừa Koa (class Provider extends Koa), nên callback() là của Koa: nó nhận
 * (req, res) đã được Express cắt bỏ mount path. Vì vậy issuer PHẢI khai đầy đủ kèm path
 * (https://host/sso/oidc) — nếu không, discovery document sẽ quảng cáo sai endpoint và RP
 * validate `iss` thất bại.
 */
const crypto = require('crypto');
const configuration = require('./configuration');
const adapter = require('./adapter');
const keys = require('./keys');

let provider = null;
let building = null;
let handler = null;

/**
 * Kênh Redis báo "danh sách client đã đổi" cho MỌI tiến trình.
 *
 * Client nạp tĩnh vào instance provider lúc boot (lib/clients.js), nên reload() chỉ có tác
 * dụng TRONG tiến trình gọi nó. Chạy pm2 cluster (hoặc nhiều node) thì thêm/sửa client trên
 * web quản trị chỉ cập nhật đúng worker phục vụ request đó; các worker còn lại giữ danh sách
 * cũ VĨNH VIỄN cho tới lần restart. Hệ quả đã gặp thật: /sso/oidc/auth rơi vào worker biết
 * client thì ra được màn đăng nhập, POST đăng nhập rơi vào worker khác thì
 * Client.find() trả undefined → người dùng thấy "không có quyền truy cập" (log:
 * `client_id "btcom2026-lab" không tồn tại`) trong khi DB có đủ.
 *
 * Pub/sub chứ KHÔNG phải queue: queue giao job cho đúng MỘT consumer, mà ở đây cần mọi
 * tiến trình cùng nghe. Dùng lại đúng cơ chế db.publish/db.subscribe mà core đã có sẵn cho
 * 'model:change' (core/db/index.js) — không thêm hạ tầng mới.
 */
const CHANNEL = 'sso:clients-changed';

// Danh tính của tiến trình này, để bỏ qua chính thông điệp mình vừa phát (tiến trình phát
// đã reload đồng bộ ngay trong request quản trị rồi — dựng lại lần nữa là phí và làm mất
// instance vừa dựng).
const INSTANCE_ID = crypto.randomUUID();

// Hàm chạy sau MỖI lần dựng provider (kể cả reload). Listener của provider gắn vào instance
// nên instance mới là mất sạch listener cũ — xem onBuild().
const afterBuild = [];

// Nối đuôi các lần reload: hai tín hiệu về gần nhau mà dựng song song thì thứ tự gán biến
// `provider` không còn xác định, có thể để lại instance CŨ làm instance đang chạy.
let reloading = Promise.resolve();

function issuerOf(app) {
    const issuer = app.config.sso && app.config.sso.issuer;
    if (!issuer) {
        throw new Error('SSO: thiếu config.sso.issuer (ví dụ "https://lilog.example.com/sso/oidc")');
    }
    let url;
    try {
        url = new URL(issuer);
    } catch (e) {
        throw new Error(`SSO: config.sso.issuer không phải URL hợp lệ: ${issuer}`);
    }
    // Mount tại /sso/oidc mà issuer không có path là lỗi im lặng khó truy nhất của setup này:
    // mọi thứ chạy cho tới khi RP so `iss` trong IdToken với endpoint nó gọi.
    if (url.pathname.replace(/\/+$/, '') === '') {
        throw new Error(
            `SSO: config.sso.issuer "${issuer}" thiếu path. Module mount tại /sso/oidc nên issuer `
            + 'phải là "<origin>/sso/oidc", nếu không RP sẽ validate claim `iss` thất bại.');
    }
    return issuer;
}

/**
 * issuer https + không tin reverse proxy = discovery quảng cáo endpoint http://.
 *
 * `issuer` lấy nguyên văn từ config nên luôn đúng, nhưng MỌI endpoint khác được oidc-provider
 * dựng từ request (helpers/oidc_context.js: `new URL(path, ctx.href)`), mà ctx.protocol của Koa
 * chỉ trả 'https' khi app.proxy bật VÀ có X-Forwarded-Proto. Tắt proxy thì token_endpoint ra
 * http:// — và RP đọc discovery sẽ POST client_secret + authorization code qua HTTP không mã hoá.
 *
 * Ném thay vì cảnh báo: chạy tiếp nghĩa là chủ động chỉ cho mọi RP một đường gửi bí mật
 * bằng plaintext. Thà /sso/oidc trả 503 (middleware xử lý) còn hơn.
 */
function assertProxyConsistency(app, issuer, proxy) {
    if (new URL(issuer).protocol !== 'https:' || proxy) { return }
    throw new Error(
        `SSO: config.sso.issuer là https ("${issuer}") nhưng chưa bật config.proxy_mode. `
        + 'Discovery sẽ quảng cáo authorization_endpoint/token_endpoint bằng http:// và RP sẽ '
        + 'gửi client_secret qua kết nối không mã hoá. Thêm `proxy_mode: true` vào config '
        + '(core/index.js cũng dùng biến này cho app.set(\'trust proxy\') — cần cho cookie '
        + 'secure và rate-limit theo IP thật).');
}

async function build(app) {
    const issuer = issuerOf(app);

    // Cảnh báo chất lượng secret ngay lúc boot — chỗ duy nhất người vận hành chắc chắn nhìn.
    const warning = keys.secretWarning(app.config.security.secret);
    if (warning) { app.logger.warn({ module: 'sso' }, `SSO: ${warning}`); }

    adapter.setClient(app.db.redis);

    const { default: Provider } = await import('oidc-provider');
    const config = await configuration.build(app);
    const instance = new Provider(issuer, config);

    // Đứng sau reverse proxy: không bật thì oidc-provider thấy scheme http và từ chối phát
    // cookie secure, hoặc dựng redirect_uri sai scheme.
    // Bám theo config.proxy_mode mà core đã dùng cho app.set('trust proxy') — hai chỗ lệch
    // nhau thì Express và oidc-provider bất đồng về scheme của cùng một request.
    instance.proxy = app.config.proxy_mode !== undefined
        ? Boolean(app.config.proxy_mode)
        : app.config.sso.trust_proxy === true;
    assertProxyConsistency(app, issuer, instance.proxy);

    provider = instance;
    handler = instance.callback();

    // Listener gắn vào instance CŨ (end_session.success, backchannel.error) đã đi theo
    // instance đó. Không gắn lại ở đây thì sau lần sửa client đầu tiên, đăng xuất từ phía RP
    // không còn huỷ express-session của lilog nữa — logout giả, và không có gì báo lỗi.
    for (const fn of afterBuild) {
        try {
            fn(app, instance);
        } catch (e) {
            app.logger.error({ err: e.message }, 'SSO: gắn lại listener sau khi dựng provider thất bại');
        }
    }

    app.logger.info({ issuer }, 'SSO: provider sẵn sàng');
    return instance;
}

/** Đăng ký việc phải làm lại sau MỖI lần dựng provider. Gọi TRƯỚC start(). */
function onBuild(fn) {
    afterBuild.push(fn);
    return fn;
}

/** Gọi một lần ở root.init(). Nuốt lỗi vào log để một module hỏng không chặn cả app boot. */
function start(app) {
    building = build(app).catch((e) => {
        app.logger.error({ err: e.message, stack: e.stack }, 'SSO: khởi tạo provider THẤT BẠI — /sso/oidc sẽ trả 503');
        provider = null;
        handler = null;
        return null;
    });
    return building;
}

/**
 * Dựng lại provider sau khi danh sách client đổi (thêm/sửa/xoá trên web quản trị).
 * Client được nạp tĩnh lúc khởi tạo nên không có cách nào khác ngoài tạo instance mới.
 * Token/session đang lưu hành KHÔNG bị ảnh hưởng — chúng nằm ở Redis, không nằm trong instance.
 */
async function reload(app) {
    await build(app);
    return provider;
}

/**
 * Báo cho các tiến trình KHÁC rằng danh sách client đã đổi.
 * Gọi SAU khi reload() tại chỗ đã xong, để tiến trình quản trị vẫn là nơi đầu tiên biết —
 * và là nơi duy nhất báo lỗi ngược lên màn hình nếu cấu hình mới không nạp được.
 * Không ném: phát tín hiệu hỏng không được làm hỏng thao tác đã ghi xong vào DB.
 */
function broadcast(app) {
    const envelope = {
        event_type: 'sso_client.changed',
        event_id: crypto.randomUUID(),
        timestamp: new Date().toISOString(),
        source: 'sso',
        version: 'v1',
        payload: { origin: INSTANCE_ID },
    };
    return Promise.resolve()
        .then(() => app.db.publish(CHANNEL, JSON.stringify(envelope)))
        .then(() => envelope)
        .catch((e) => {
            app.logger.error({ err: e.message, event_id: envelope.event_id },
                'SSO: không phát được tín hiệu nạp lại client — các tiến trình khác vẫn giữ cấu hình cũ');
            return null;
        });
}

/** Tín hiệu này có phải của tiến trình khác không? Của chính mình thì bỏ qua. */
function isForeign(msg) {
    if (!msg || typeof msg !== 'object') { return false }
    if (msg.event_type !== 'sso_client.changed') { return false }
    return (msg.payload && msg.payload.origin) !== INSTANCE_ID;
}

/** Nạp lại theo tín hiệu, nối đuôi nhau. Hỏng thì giữ nguyên provider đang chạy. */
function applyChange(app, msg) {
    reloading = reloading
        .then(() => reload(app))
        .then(() => {
            app.logger.info({ event_id: msg && msg.event_id },
                'SSO: đã nạp lại danh sách client theo tín hiệu từ tiến trình khác');
        })
        .catch((e) => {
            app.logger.error({ err: e.message, event_id: msg && msg.event_id },
                'SSO: nạp lại danh sách client theo tín hiệu THẤT BẠI — vẫn dùng cấu hình cũ');
        });
    return reloading;
}

/**
 * Nghe kênh thay đổi client. Gọi một lần ở root.init(), TRONG MỌI tiến trình.
 * Trả false khi không có Redis (dev chạy session pg) — lúc đó chỉ có một tiến trình nên
 * reload tại chỗ là đủ.
 */
function listen(app) {
    if (!app.db || typeof app.db.subscribe !== 'function' || !app.db.sub) {
        app.logger.warn({ channel: CHANNEL },
            'SSO: không có kênh Redis để nghe thay đổi client — chạy nhiều tiến trình thì '
            + 'client mới chỉ có hiệu lực ở tiến trình xử lý request quản trị');
        return false;
    }
    app.db.subscribe(CHANNEL);
    app.db.on(CHANNEL, function (msg) {
        if (typeof msg === 'string') {
            app.logger.warn({ channel: CHANNEL }, 'SSO: tín hiệu nạp lại client không đọc được — bỏ qua');
            return;
        }
        if (!isForeign(msg)) { return }
        applyChange(app, msg);
    });
    return true;
}

/** Chờ mọi lần nạp lại đang chạy — cho test và cho lúc tắt máy. */
function whenIdle() { return reloading }

function get() { return provider }
function isReady() { return provider !== null && handler !== null }
function whenReady() { return building || Promise.resolve(provider) }

/** Middleware Express bọc provider, chịu được giai đoạn provider chưa build xong. */
function middleware() {
    return function (req, res, next) {
        if (!handler) {
            res.status(503)
                .set('Retry-After', '5')
                .json({ error: 'temporarily_unavailable', error_description: 'SSO provider chưa sẵn sàng' });
            return;
        }
        // Koa tự kết thúc response; không gọi next() để Express khỏi xử lý tiếp.
        handler(req, res);
    };
}

module.exports = {
    start, build, reload, get, isReady, whenReady, middleware, issuerOf, assertProxyConsistency,
    onBuild, broadcast, listen, isForeign, whenIdle, CHANNEL, INSTANCE_ID,
};
