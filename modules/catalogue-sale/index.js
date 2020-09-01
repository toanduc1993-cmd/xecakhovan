const core = require('template-core'), 
    NavigationBuilder = core.NavigationBuilder,
    RouteBuilder = core.RouteBuilder;

const p = require('./auth');
var root = {
    id: 'catsale',
    prefix: "/admin/catalogue-sale",
    name: 'Catalogue Sales',
    permissions: p,
    startpage: 'catsale',
    router: core.Router(),
    models: ['catsale.tier', 'catsale.agency', 'catsale.product.commission']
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
rt.get('catsale', '/', controller.home);
rt.get('catsale-agency', '/agency', controller.agency);
rt.get('catsale-policy', '/policy', controller.policy);

const controller = require('./report');


rt.build(root.router);
nav.register([
    {parent: 'root', id: 'catsale-agency', url: 'catsale-agency', text: 'Đại lý', p: p.MANAGE},
    {parent: 'root', id: 'catsale-report', url: '#', text: 'Báo cáo', p: p.REPORT},
    {parent: 'root', id: 'catsale-setting', url: '#', text: 'Settings', p: p.MANAGE},
    {parent: 'catsale-setting', id: 'catsale-policy', url: 'catsale-policy', text: 'Chính sách', p: p.MANAGE},

])
// root.portalnav = [
//     {parent: 'root', id: 'sale-market', url: "portal-page", text: "Chợ", params: {module: 'sale', page: 'store'}}
// ]
module.exports = root;