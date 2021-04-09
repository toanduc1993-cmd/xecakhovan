const core = require('template-core'), 
    RouteBuilder = core.RouteBuilder;

const common = require('./api');

var root = {
    id: 'telegram',
    prefix: "/telegram",
    name: 'Telegram',
    router: core.Router(),
    init(app){
        //khi chay bang pm2, chi co 1 process hung event.
        if (process.env.NODE_APP_INSTANCE === undefined || process.env.NODE_APP_INSTANCE == '0'){
            app.db.subscribe('tp.trip:change');
            common.listen(app.db);
        }
    }
};

/**
 * TODO: navigation are currently shared among all instances
 */
var rt = new RouteBuilder(root.prefix);

rt.post('tele-handle-message', '/:token', common.callback);
rt.build(root.router);

module.exports = root;