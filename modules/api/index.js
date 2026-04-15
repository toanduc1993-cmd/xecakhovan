const path = require('path');
const core = require('template-core'), 
    RouteBuilder = core.RouteBuilder;
const passport = require('passport'),
JwtStrategy = require('passport-jwt').Strategy,
ExtractJwt = require('passport-jwt').ExtractJwt;
const AuthTokenStrategy = require('passport-auth-token').Strategy;
const BasicStrategy = require('passport-http').BasicStrategy;

var root = {
    id: 'api',
    prefix: "/api/v1",
    name: 'API V0.1',
    router: core.Router(),
    init(app){
        var opts = {}
        opts.jwtFromRequest = ExtractJwt.fromAuthHeaderAsBearerToken();
        opts.secretOrKey = app.config.security.secret;
        const User = app.db.getModel('user');
        // opts.issuer = 'accounts.examplesoft.com';
        // opts.audience = 'yoursite.net';
        passport.use(new JwtStrategy(opts, async function(jwt_payload, done) {
            try{
                let p = await app.auth.get_permission_dict(jwt_payload.sub);
                let user = await User.findById(jwt_payload.sub);
                user.permissions = p;
                let roles = await User.roles.search([['user_id', '=', user.id]]);
                user.roles = roles.map(r => r.role_id);
                return done(null, user);
            }catch(e){
                return done(null, false);
            }
        }));

        passport.use(new BasicStrategy(async function(username, pass, done){
            try{
                let password = app.auth.hash(pass);
                let user = await User.findOne([['username', '=', username], ["password", '=', password], ['active', '=', true]]);
                let p = await app.auth.get_permission_dict(user.id);
                user.permissions = p;
                let roles = await User.roles.search([['user_id', '=', user.id]]);
                user.roles = roles.map(r => r.role_id);
                return done(null, user);
            }catch(e){
                done(null, false);
            }
        }))

        passport.use(new AuthTokenStrategy({params: true}, async function(token, done){
            try{
                let tokens = token.split(':');
                let password = app.auth.hash(tokens[1]);
                let user = await User.findOne([['username', '=', tokens[0]], ["password", '=', password], ['active', '=', true]]);
                let p = await app.auth.get_permission_dict(user.id);
                user.permissions = p;
                let roles = await User.roles.search([['user_id', '=', user.id]]);
                user.roles = roles.map(r => r.role_id);
                return done(null, user);
            }catch(e){
                done(null, false);
            }
        }))
    }
};

/**
 * TODO: navigation are currently shared among all instances
 */
const authentication = require('./authentication');
let public = new RouteBuilder(root.prefix);
public.post("api-login", "/login", authentication.login);
public.post("api-refresh-token", "/refresh-token", authentication.refreshToken);

public.build(root.router);

var rt = new RouteBuilder(root.prefix);
const common = require('./api');
const upload = require('./upload');
rt.post('api-upload', '/upload',
    [passport.authenticate(['jwt', 'basic'], { session: false, params: true }), upload.middleware, upload.handler]);
rt.post('api-model-execute', '/execute', [passport.authenticate(['jwt', 'basic', 'authtoken'], { session: false, params: true }), common.execute]);
rt.post('api-model-execute', '/:model/:method', [passport.authenticate(['jwt', 'basic'], { session: false, params: true }), common.execute2]);

const kiotviet = require('./kiotviet_webhook');
rt.post('api-kiotviet-webhook-order', '/kiotviet/:token/order', 
    [passport.authenticate('authtoken', {session: false, params: true}), kiotviet.order]);
rt.post('api-kiotviet-webhook-product', '/kiotviet/:token/product', 
    [passport.authenticate('authtoken', {session: false, params: true}), kiotviet.product]);
rt.post('api-kiotviet-webhook-customer', '/kiotviet/:token/customer', 
    [passport.authenticate('authtoken', {session: false, params: true}), kiotviet.customer]);
rt.build(root.router);

module.exports = root;