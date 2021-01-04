const path = require('path');
const core = require('template-core'), 
    RouteBuilder = core.RouteBuilder;
const passport = require('passport'),
JwtStrategy = require('passport-jwt').Strategy,
ExtractJwt = require('passport-jwt').ExtractJwt;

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
                console.log(jwt_payload);
                let p = await app.auth.get_permission_dict(jwt_payload.sub);
                let user = await User.findById(jwt_payload.sub);
                user.permissions = p;
                return done(null, user);
            }catch(e){
                return done(e, false);
            }
        }));
    }
};

/**
 * TODO: navigation are currently shared among all instances
 */
const authentication = require('./authentication');
let public = new RouteBuilder(root.prefix);
public.post("api-login", "/login", authentication.login);

public.build(root.router);

var rt = new RouteBuilder(root.prefix);
root.router.use(passport.authenticate('jwt', { session: false }))
root.router.use(function(req, res, next){
    next();    
})

const common = require('./api');
rt.post('api-model-execute', '/execute', common.execute);
rt.build(root.router);

module.exports = root;