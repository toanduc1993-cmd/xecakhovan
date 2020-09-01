const core = require('template-core'), 
    NavigationBuilder = core.NavigationBuilder,
    RouteBuilder = core.RouteBuilder;

var root = {
    id: 'portal',
    prefix: "/portal",
    name: 'Customer Portal',
    //permissions: {},
    router: core.Router(),
    models: []
};

/**
 * TODO: navigation are currently shared among all instances
 */
var nav = new NavigationBuilder();
var rt = new RouteBuilder(root.prefix);
root.router.use(core.auth.authenticated);
root.router.use(function(req, res, next){
    res.locals.moduleNavigations = req.db.app.portalnav.build(req);
    //res.locals.moduleName = root.name;
    next();    
})

const controller = require('./controller');
rt.get('portal-profile', '/profile', controller.profile);
rt.post('portal-update-profile', '/profile', controller.updateProfile);
rt.post('portal-update-my-password', '/password', controller.updateMyPassword);
rt.post('portal-my-address', '/address', controller.my_address);
rt.get('portal-page', '/:module/:page', controller.module);
rt.get('portal-home', '/', controller.home);

rt.build(root.router);
//nav.register([])

module.exports = root;