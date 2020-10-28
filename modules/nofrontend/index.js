const core = require('template-core'), 
    RouteBuilder = core.RouteBuilder;

/**
 * A dummy module for system without a frontend
 */
var root = {
    id: 'website-frontend',
    prefix: "/",
    name: 'Website Frontend',
    permissions: null,
    startpage: '#',
    router: core.Router()
};

var rt = new RouteBuilder(root.prefix);
rt.get('home', '/', function(req, res, next){
    res.redirect('/system');
});
rt.build(root.router);

module.exports = root;