const express = require('express'),
    path = require('path'),
    cookieParser = require('cookie-parser'),
    passport = require('passport'),
    fs = require('fs'),
    bodyParser = require('body-parser'),
    helmet = require('helmet');

const { randomUUID } = require('node:crypto');
const http = require('http');
const Auth = require('./auth'),
    NavigationBuilder = require('./lib/nav'),
    RouteBuilder = require('./lib/routebuilder');
const View = require('./lib/view'), 
    Tasks = require('./services/tasks');
const {File} = require('./services/fs');
const {Storage} = require('./services/storage');

var saga = {
    appdir: path.resolve('.'),
    utils: require('./lib/utils'),
    models: require('./db/models/base'),
    hooks: require('./lib/hooks'),
    // Module đã nạp: require('template-core').modules.get('transport') (core/lib/module-registry.js)
    modules: require('./lib/module-registry'),
}

function SagaApp(config) {
    saga.config = require(config);
    this.config = saga.config;
    this.view_basedir = path.join(__dirname, '../views', this.config.views),
    //might create new instance instead
    this.log = require('./services/logger');
    this.log.init(this.config.log);
    this.logger = this.log.getLogger('app');
    this.user = {name: "Guest"};
    this.working_dir = path.resolve('.');
    this.app_dir = path.join(__dirname, '../');
    this.fs = new File(this);
    // XECA (ADR XK-0007): file người dùng ghi qua app.storage — đĩa local hoặc GCS/S3/MinIO
    this.storage = new Storage(this);
}

const { AsyncLocalStorage } = require('node:async_hooks');
const asyncLocalStorage = new AsyncLocalStorage();

SagaApp.prototype.attachContext = function(context, next){
    asyncLocalStorage.run(context, next);
}

SagaApp.prototype.getContext = function(){
    return asyncLocalStorage.getStore();
}

const DB = require('./db'),
    Navigation = require('./lib/nav'),
     _modules = require('./module');
SagaApp.prototype.startExpress = function(db, router){
    var app = express();
    let config = this.config;
    let auth = this.auth;
    const logger = this.logger;
    //if local strategy is used. This can be configurable
    passport.use(auth.LocalStrategy());
    
    passport.serializeUser(auth.serializeUser);
    passport.deserializeUser((id, done) => { auth.deserializeUser(id, done)});

    // view engine setup
    app.set("env", config.env);
    if (config.proxy_mode){
        app.set('trust proxy', config.proxy_mode);
    }
    app.set('view', View);
    app.set('views', [path.join(__dirname, '../views', config.views), path.join(__dirname, '../modules/:module/views')]);
    app.set('view engine', 'pug');
    app.use(helmet({
        contentSecurityPolicy: false, // CSP managed per-module via meta tags
        crossOriginEmbedderPolicy: false, // allows embedded resources (charts, maps)
    }));
    // Request ID — correlate logs across a single request lifecycle
    app.use((req, res, next) => {
        const incoming = req.headers['x-request-id'];
        req.id = (typeof incoming === 'string' && incoming.length > 0 && incoming.length <= 128)
            ? incoming
            : randomUUID();
        res.setHeader('X-Request-Id', req.id);
        next();
    });
    // CORS — whitelist from config.cors.origins (array). Empty/missing → no CORS header (same-origin only)
    const corsOrigins = (config.cors && Array.isArray(config.cors.origins)) ? config.cors.origins : [];
    if (corsOrigins.length > 0) {
        app.use((req, res, next) => {
            const origin = req.headers.origin;
            if (origin && corsOrigins.includes(origin)) {
                res.setHeader('Access-Control-Allow-Origin', origin);
                res.setHeader('Vary', 'Origin');
                res.setHeader('Access-Control-Allow-Credentials', 'true');
                res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
                res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,X-Request-Id,Idempotency-Key');
                res.setHeader('Access-Control-Expose-Headers', 'X-Request-Id');
                if (req.method === 'OPTIONS') return res.status(204).end();
            }
            next();
        });
    }
    // Health check — unauthenticated, pings PG + Redis
    app.get('/health', async (_req, res) => {
        const result = { status: 'ok', db: 'ok', redis: 'ok', ts: new Date().toISOString() };
        try {
            await db.pool.query('SELECT 1');
        } catch (e) {
            result.status = 'degraded';
            result.db = 'down';
        }
        if (db.redis) {
            try {
                const pong = await db.redis.ping();
                if (pong !== 'PONG') throw new Error('unexpected redis response');
            } catch (e) {
                result.status = 'degraded';
                result.redis = 'down';
            }
        } else {
            result.redis = 'disabled';
        }
        res.status(result.status === 'ok' ? 200 : 503).json(result);
    });
    app.use(bodyParser.json({limit: '10mb'}));
    app.use(bodyParser.urlencoded({ extended: true }));
    app.use(cookieParser());
    // XECA (ADR XK-0007): khi lưu object storage, /attachments/* và /content/* chuyển sang URL ký tạm
    app.get(/^\/(attachments|content)\/./, this.storage.middleware());
    app.use(express.static(path.join(__dirname, '../public')));
    //setup session
    const session = require('express-session');
    let store;
    let sessionOpts = Object.assign({}, config.session.options);
    switch (config.session.store){
        case "redis":
            const { RedisStore } = require('connect-redis');
            sessionOpts.client = db.redis;
            store = new RedisStore(sessionOpts);
            this.sessionStore = store;
            break;
        case "pg":
        default:
            const ConnectPG = require('connect-pg-simple')(session);
            sessionOpts.pool = db.pool;
            store = new ConnectPG(sessionOpts);
            break;
    }
    const isProduction = config.env === 'production';
    app.use(session({
        // Tên cookie cấu hình được: cookie phân biệt theo domain, KHÔNG theo cổng -> hai app cùng
        // chạy trên một host (vd localhost:3413 và localhost:3407) mà cùng tên 'connect.sid' sẽ ghi
        // đè session của nhau.
        name: config.session.name || 'connect.sid',
        secret: config.security.secret,
        resave: false,
        saveUninitialized: false,
        store,
        cookie: {
            httpOnly: true,
            secure: isProduction,
            sameSite: 'lax',
            maxAge: 8 * 60 * 60 * 1000, // 8 hours
        },
    }));
    app.use(passport.initialize());
    app.use(passport.session());

    //authentication middleware
    app.use(auth.middleware());
    
    //Localization
    const i18n = require('i18n');
    i18n.configure(config.i18n);
    app.use(i18n.init);
    //route from modules
    app.use(router);

    // catch 404 and forward to error handler
    // YCBS-03 đợt 3 (lỗi kiểm thử lab số 9, cách b): thông điệp không chứa địa chỉ trang; địa chỉ chỉ ghi nhật ký (core/lib/error-page.js).
    const errorPage = require('./lib/error-page');
    app.use(function (req, res, next) {
        next(errorPage.notFound(req));
    });

    // error handlers

    // development error handler
    // will print stacktrace — chỉ khi cấu hình bật riêng show_error_stack: true (mặc định tắt, kể cả env development).
    if (app.get('env') === 'development' && errorPage.showStack(config)) {
        app.use(function (err, req, res, next) {
            if (err.message == 'User not found'){
                req.session.destroy(() => {});
            }
            res.status(err.status || 500);
            logger.error({err: err.message, stack: err.stack, request_id: req.id}, 'dev error handler');
            res.render('error', {
                message: err.message,
                error: err
            });
        });
    }

    // production error handler
    // no stacktraces leaked to user
    app.use(function (err, req, res, next) {
        if (err.message == 'User not found'){
            req.session.destroy(() => {});
        }
        res.status(err.status || 500);
        logger.error({err: err.message, stack: err.stack, request_id: req.id, url: req.url}, 'request error');
        // 403 và lỗi khác như trước; 404: trang tiếng Việt riêng, không địa chỉ, không vết lỗi.
        const page = errorPage.view(err);
        res.render(page.name, page.locals);
    });
    app.set('port', config.port);
    var server = http.createServer(app);
    server.on('listening', () => {
        var addr = server.address();
        var bind = typeof addr === 'string' ? 'pipe ' + addr : 'port ' + addr.port;
        this.logger.info({bind}, 'server listening');
    });
    return server;
}
SagaApp.prototype.start = async function () {
    try{
        this.logger.info("Starting application");
        process.env.NODE_ENV = this.config.env;
        saga.currentApp = this;
        this.auth = new Auth(this, this.config.security);
        this.navigation = new Navigation();
        this.portalnav = new Navigation();
        let db = new DB(this);
        await db.connect(this.config.database);
        this.db = db;
        this.tasks = new Tasks(db);
        //load modules
        await _modules.load(this, this.config.modules);
        let server = this.startExpress(db, _modules.router)
        server.listen(this.config.port);
        const _logger = this.logger;
        function shutDown() {
            /**
             * Đóng connection rồi send request cho client yêu cầu restart
             * Khi đó có thể giải phóng connection để server restart mà không cần
             * phải timeout.
             */
            server.close(e => {
                _logger.info('http server closed');
                if (e){
                    _logger.error({err: e.message}, 'error while shutdown');
                    process.exit(1);
                }else{
                    db.disconnect().then(e => {
                        _logger.info({err: e ? e.message : null}, 'database closed');
                        process.exit(0);
                    });
                }
            });
            //fire signal to end all server sent event so we can restart
            db.emit('effects:close', {});
            //Chờ 20s rồi force shutdown.
            setTimeout(() => {
                _logger.error('could not close connections in time, forcefully shutting down');
                process.exit(1);
            }, 20000);
        }
        process.on("SIGTERM", shutDown);
        process.on("SIGINT", shutDown);
    }catch(e){
        this.logger.error({err: e.message, stack: e.stack}, 'startup failed');
        process.exit(1);
    }
}

saga.module = require('./module');
saga.app = SagaApp;
saga.RouteBuilder = RouteBuilder;
saga.NavigationBuilder = NavigationBuilder;
saga.Router = express.Router;
//TODO: for changes
saga.auth = new Auth();
//saga.schemas = require('./db/schemas');

/**
 * Auto load new code if the file changed
 * @param {*} module 
 * @returns 
 */
 saga.require_auto = function (module){
    let id = require.resolve(module);
    let stat = fs.statSync(id);
    let m = require(module);
    let mtime = stat.mtime.getTime();
    if (m._mtime && m._mtime != mtime){
        delete require.cache[id];
        m = require(module);
    }
    m._mtime = mtime;
    return m;
}

module.exports = saga;