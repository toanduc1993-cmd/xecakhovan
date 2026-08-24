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
const configuration = require('./configuration');
const adapter = require('./adapter');
const keys = require('./keys');

let provider = null;
let building = null;
let handler = null;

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
    app.logger.info({ issuer }, 'SSO: provider sẵn sàng');
    return instance;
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

module.exports = { start, build, reload, get, isReady, whenReady, middleware, issuerOf, assertProxyConsistency };
