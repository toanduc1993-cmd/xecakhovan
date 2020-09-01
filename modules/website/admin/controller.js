const core = require('template-core');
var ctrl = {};
const _actions = require('./auth'), 
utils = require('./utils');

ctrl.list = async function (req, res, next) {
    try {
        req.required(_actions.MANAGE);
        let config = core.currentApp.config;
        let db = core.currentApp.db;

        let views = await utils.loadView(config.pages.views, config.pages.folders);
        let pages = await db.search('website.page', [], {fields: ['id', 'name']});
        if (req.query.id){
            res.render('website:pages-detail', {
                recordId: req.query.id,
                views,
                pages
            });
        }else{
            res.render('website:pages', {
                views,
                pages
            });
        }
    } catch (e) {
        next(e)
    }
}

module.exports = ctrl;
