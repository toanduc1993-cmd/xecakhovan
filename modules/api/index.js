const core = require('template-core'),
    RouteBuilder = core.RouteBuilder;
const express = require('express');
const swaggerUi = require('swagger-ui-express');
const openApiSpec = require('./docs/openapi');
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const passport = require('passport'),
JwtStrategy = require('passport-jwt').Strategy,
ExtractJwt = require('passport-jwt').ExtractJwt;
const AuthTokenStrategy = require('passport-auth-token').Strategy;
const BasicStrategy = require('passport-http').BasicStrategy;

const root = {
    id: 'api',
    // Mount at root — v1 and v2 sub-routers are attached inside this router at their own prefixes.
    prefix: "/api/",
    name: 'API',
    router: core.Router(),
    init(app){
        const opts = {}
        opts.jwtFromRequest = ExtractJwt.fromAuthHeaderAsBearerToken();
        opts.secretOrKey = app.config.security.secret;
        const User = app.db.getModel('user');
        passport.use(new JwtStrategy(opts, async function(jwt_payload, done) {
            try{
                const p = await app.auth.get_permission_dict(jwt_payload.sub);
                const user = await User.findById(jwt_payload.sub);
                // Tài khoản bị khoá: từ chối ngay mọi mã truy cập còn hạn (XECA Kho vận YCBS-01 §8.2).
                if (!user || user.active === false) return done(null, false);
                user.permissions = p;
                const roles = await User.roles.search([['user_id', '=', user.id]]);
                user.roles = roles.map(r => r.role_id);
                return done(null, user);
            }catch(e){
                return done(null, false);
            }
        }));

        passport.use(new BasicStrategy(async function(username, pass, done){
            try{
                const user = await User.findForAuth(username);
                if (!user || user.active === false || !(await app.auth.verify(user.password, pass))) return done(null, false);
                if (!user.password.startsWith('$argon2')) {
                    app.auth.hashAsync(pass)
                        .then(newHash => User._write({ id: user.id, password: newHash }, {}, { no_db_log: true }))
                        .catch(e => app.logger.warn({err: e.message, user_id: user.id}, 'basic auth rehash failed'));
                }
                const p = await app.auth.get_permission_dict(user.id);
                user.permissions = p;
                const roles = await User.roles.search([['user_id', '=', user.id]]);
                user.roles = roles.map(r => r.role_id);
                return done(null, user);
            }catch(e){
                done(null, false);
            }
        }))

        passport.use(new AuthTokenStrategy({params: true}, async function(token, done){
            try{
                const tokens = token.split(':');
                const user = await User.findForAuth(tokens[0]);
                if (!user || !(await app.auth.verify(user.password, tokens[1]))) return done(null, false);
                if (!user.password.startsWith('$argon2')) {
                    app.auth.hashAsync(tokens[1])
                        .then(newHash => User._write({ id: user.id, password: newHash }, {}, { no_db_log: true }))
                        .catch(e => app.logger.warn({err: e.message, user_id: user.id}, 'authtoken rehash failed'));
                }
                const p = await app.auth.get_permission_dict(user.id);
                user.permissions = p;
                const roles = await User.roles.search([['user_id', '=', user.id]]);
                user.roles = roles.map(r => r.role_id);
                return done(null, user);
            }catch(e){
                done(null, false);
            }
        }))
    }
};

const authentication = require('./authentication');
const common = require('./api');
const apiUpload = require('./upload');
const { validateLogin, validateRefreshToken, validateExecute, validateExecute2Params, validateExecute2Body } = require('./schemas');
const { validateBody, validateParams } = require('./validation');
const { idempotency } = require('./idempotency');
const { v1Adapter } = require('./v1_adapter');
const { denyScoped, scopeGuard } = require('./api_scope');
const { fail } = require('template-core/lib/response');

// Login rate limit stays BEFORE auth — it's the gate against credential stuffing.
// Keyed by IP (default) — at login time we don't have req.user yet.
const apiLoginRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
});
// Execute rate limit runs AFTER auth — key by user_id so noisy-neighbor IPs (shared NAT) don't
// deny legitimate traffic from other users behind the same gateway.
const apiExecuteRateLimit = rateLimit({
    windowMs: 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req, res) => req.user ? `u:${req.user.id}` : `ip:${ipKeyGenerator(req, res)}`,
});

// Pre-auth rate limit — counts only failed auth attempts per IP. Protects against CPU DoS from
// Basic/AuthToken brute force where each failure runs argon2 verify (memoryCost=64MB, timeCost=3).
// skipSuccessfulRequests: true means authenticated traffic isn't throttled by this limiter;
// only 4xx responses from the auth chain count toward the quota.
const apiAuthFailureRateLimit = rateLimit({
    windowMs: 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    keyGenerator: (req, res) => `ip:${ipKeyGenerator(req, res)}`,
});

// Body size guard for /api/v* — core bodyParser allows up to 10mb globally, but API calls
// should be compact. Content-Length check runs BEFORE parser work on the handler; clients
// omitting Content-Length slip through (rare for legit JSON clients).
const API_MAX_BODY = 1 * 1024 * 1024; // 1 MiB
function limitBodySize(bytes) {
    return function (req, res, next) {
        // Bỏ qua multipart/form-data (upload ảnh) — multer tự giới hạn số file/kích thước.
        const ct = String(req.headers['content-type'] || '');
        if (ct.indexOf('multipart/form-data') > -1) return next();
        const len = parseInt(req.headers['content-length'] || '0', 10);
        if (len > bytes) {
            return res.status(413).json(fail('PAYLOAD_TOO_LARGE',
                `Request body exceeds ${bytes} bytes`, {request_id: req.id}));
        }
        next();
    };
}

root.router.use('/docs', swaggerUi.serve, swaggerUi.setup(openApiSpec));

/**
 * /api/v1 — legacy response shape. Preserved for backward compatibility.
 * Handlers are the v2 handlers, wrapped with v1Adapter which transforms the response envelope
 * back into the legacy shape on its way out. Scheduled for removal 2 sprint after v2 launch.
 * See README "API versioning" section for audit trail.
 */
const v1Router = express.Router();
v1Router.use(limitBodySize(API_MAX_BODY));
const v1Routes = new RouteBuilder('/v1');
// v1 nằm ngoài bề mặt của mọi tài khoản bị giới hạn (account_type khác 'system') — các client
// đó dùng v2. Guard đặt ngay sau passport.authenticate, TRƯỚC idempotency để request bị từ chối
// không sinh cache. Cơ chế: api_scope.js; danh sách cho phép do module chủ quản đăng ký.
v1Routes.post('api-v1-login', '/login', [apiLoginRateLimit, validateBody(validateLogin), v1Adapter('auth-login'), authentication.login]);
v1Routes.post('api-v1-refresh-token', '/refresh-token', [validateBody(validateRefreshToken), v1Adapter('auth-refresh'), authentication.refreshToken]);
// Middleware order matters — idempotency wraps res.json BEFORE v1Adapter, so v1Adapter
// transforms the envelope FIRST (LIFO), then idempotency caches the legacy-shaped body.
// Do not reorder without updating v1_adapter.js + idempotency.js notes.
v1Routes.post('api-v1-model-execute', '/execute', [apiAuthFailureRateLimit, passport.authenticate(['jwt', 'basic', 'authtoken'], { session: false, params: true }), denyScoped({ route: 'v1-execute', legacy: true }), apiExecuteRateLimit, idempotency({ scope: 'v1-execute' }), validateBody(validateExecute), v1Adapter('execute'), common.execute]);
// Upload nhiều ảnh hiện trường (field 'files') — đặt TRƯỚC catch-all /:model/:method.
v1Routes.post('api-v1-upload', '/upload', [apiAuthFailureRateLimit, passport.authenticate(['jwt', 'basic'], { session: false }), denyScoped({ route: 'v1-upload', legacy: true }), apiUpload.middleware, apiUpload.handler]);
v1Routes.post('api-v1-model-execute2', '/:model/:method', [apiAuthFailureRateLimit, passport.authenticate(['jwt', 'basic'], { session: false, params: true }), denyScoped({ route: 'v1-execute2', legacy: true }), apiExecuteRateLimit, idempotency({ scope: 'v1-execute2' }), validateParams(validateExecute2Params), validateBody(validateExecute2Body), v1Adapter('execute2'), common.execute2]);

v1Routes.build(v1Router);
root.router.use('/v1', v1Router);

/**
 * /api/v2 — current response envelope: { data, error, meta }.
 * New clients should target v2. Errors return { data: null, error: { code, message, request_id, ... } }.
 */
const v2Router = express.Router();
v2Router.use(limitBodySize(API_MAX_BODY));
const v2Routes = new RouteBuilder('/v2');
v2Routes.post('api-v2-login', '/login', [apiLoginRateLimit, validateBody(validateLogin), authentication.login]);
v2Routes.post('api-v2-refresh-token', '/refresh-token', [validateBody(validateRefreshToken), authentication.refreshToken]);
v2Routes.post('api-v2-logout', '/logout', [validateBody(validateRefreshToken), authentication.logout]);
// scope ('v2-execute') must stay distinct from v1 scope — they cache different response shapes
// under the same Idempotency-Key. See v1_adapter.js.
// /execute (dạng body {model, method, args}) và /upload là API vận hành nội bộ — không nằm
// trong bề mặt của tài khoản bị giới hạn. Chặn thẳng.
v2Routes.post('api-v2-model-execute', '/execute', [apiAuthFailureRateLimit, passport.authenticate(['jwt', 'basic', 'authtoken'], { session: false, params: true }), denyScoped({ route: 'v2-execute' }), apiExecuteRateLimit, idempotency({ scope: 'v2-execute' }), validateBody(validateExecute), common.execute]);
v2Routes.post('api-v2-upload', '/upload', [apiAuthFailureRateLimit, passport.authenticate(['jwt', 'basic'], { session: false }), denyScoped({ route: 'v2-upload' }), apiUpload.middleware, apiUpload.handler]);
// Tài khoản bị giới hạn chỉ gọi được (model, method) trong scope module chủ quản đã đăng ký
// qua api_scope.registerScope() — vd btnet đăng ký scope 'member' cho App BTNET Member.
v2Routes.post('api-v2-model-execute2', '/:model/:method', [apiAuthFailureRateLimit, passport.authenticate(['jwt', 'basic'], { session: false, params: true }), scopeGuard(), apiExecuteRateLimit, idempotency({ scope: 'v2-execute2' }), validateParams(validateExecute2Params), validateBody(validateExecute2Body), common.execute2]);
v2Routes.build(v2Router);
root.router.use('/v2', v2Router);

module.exports = root;
