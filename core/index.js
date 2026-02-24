const express = require('express'),
    path = require('path'),
    cookieParser = require('cookie-parser'),
    passport = require('passport'),
    bodyParser = require('body-parser');

const http = require('http');
const Auth = require('./auth'),
    NavigationBuilder = require('./lib/nav'),
    RouteBuilder = require('./lib/routebuilder');
const View = require('./lib/view'), 
    Tasks = require('./services/tasks');
const {File} = require('./services/fs');

var saga = {
    appdir: path.resolve('.'),
    utils: require('./lib/utils'),
    models: require('./db/models/base'),
    hooks: require('./lib/hooks'),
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
    app.use(bodyParser.json({limit: '10mb'}));
    app.use(bodyParser.urlencoded({ extended: true }));
    app.use(cookieParser());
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
    app.use(session({
        secret: config.security.secret,
        resave: false,
        saveUninitialized: false,
        store,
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
    app.use(function (req, res, next) {
        var err = new Error('Not Found: ' + req.url);
        err.status = 404;
        next(err);
    });

    // error handlers

    // development error handler
    // will print stacktrace
    if (app.get('env') === 'development') {
        app.use(function (err, req, res, next) {
            if (err.message == 'User not found'){
                req.session.destroy(() => {});
            }
            res.status(err.status || 500);
            console.log(err);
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
        if (err.status == 403) {
            res.render('error403', { message: err.message });
            return;
        }
        res.render('error', {
            message: 'Opps! :-(',
            error: false
        });
    });
    app.set('port', config.port);
    var server = http.createServer(app);
    server.on('listening', () => {
        var addr = server.address();
        var bind = typeof addr === 'string' ? 'pipe ' + addr : 'port ' + addr.port;
        console.log("Listening on", bind);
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
        function shutDown() {
            /**
             * Đóng connection rồi send request cho client yêu cầu restart
             * Khi đó có thể giải phóng connection để server restart mà không cần
             * phải timeout.
             */
            server.close(e => {
                console.log("http server closed");
                if (e){
                    console.log("error while shutdown", e)
                    process.exit(1);
                }else{
                    db.disconnect().then(e => {
                        console.log("database closed", e);
                        process.exit(0);
                    });
                }
            });
            //fire signal to end all server sent event so we can restart
            db.emit('effects:close', {});
            //Chờ 20s rồi force shutdown.
            setTimeout(() => {
                console.error('Could not close connections in time, forcefully shutting down');
                process.exit(1);
            }, 20000);
        }
        process.on("SIGTERM", shutDown);
        process.on("SIGINT", shutDown);
    }catch(e){
        console.log(e);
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