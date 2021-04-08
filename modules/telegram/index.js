const core = require('template-core'), 
    RouteBuilder = core.RouteBuilder;

var root = {
    id: 'telegram',
    prefix: "/telegram",
    name: 'Telegram',
    router: core.Router(),
    init(app){
        
    }
};

/**
 * TODO: navigation are currently shared among all instances
 */
var rt = new RouteBuilder(root.prefix);
const common = require('./api');
rt.post('tele-handle-message', '/:token', common.callback);
rt.build(root.router);

module.exports = root;