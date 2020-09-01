const core = require('template-core'), 
    NavigationBuilder = core.NavigationBuilder,
    RouteBuilder = core.RouteBuilder;

const p = require('./auth');
var root = {
    id: 'catsale-shop',
    prefix: "/shop",
    name: 'Catalogue Sales Shop',
    permissions: p,
    router: core.Router(),
    models: []
};

// root.init = function(app){
    
// }
/**
 * TODO: navigation are currently shared among all instances
 */
var nav = new NavigationBuilder();
var rt = new RouteBuilder(root.prefix);
root.router.use(core.auth.authenticated);
root.router.use(function(req, res, next){
    res.locals.moduleNavigations = nav.build(req);
    res.locals.moduleName = root.name;
    next();    
})

const controller = require('./controller');
//rt.get('catsale', '/', controller.home);

rt.build(root.router);

module.exports = root;