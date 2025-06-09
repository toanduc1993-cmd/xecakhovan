const core = require('template-core'), 
    RouteBuilder = core.RouteBuilder;

const common = require('./api');

/**
 * Hứng webhook từ mattermost
 */
var root = {
    id: 'mattermost',
    prefix: "/mattermost",
    name: 'Mattermost',
    router: core.Router(),
    init(app){
        common.init(app);
    }
};

/**
 * TODO: navigation are currently shared among all instances
 */
var rt = new RouteBuilder(root.prefix);

rt.post('mattermost-webhook', '/:token', common.callback);
rt.build(root.router);

module.exports = root;