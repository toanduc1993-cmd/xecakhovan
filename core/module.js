const path = require('path');
const
    express = require('express'),
    _ = require('lodash'),
    RouteBuilder = require('./lib/routebuilder');
const moment = require('moment');
//Load modules
var rt = new RouteBuilder("");
var root = {
    router: express.Router()
};
function load(app, modules){
    root.router.use(function (req, res, next) {
        res.locals.app = { 
            name: app.config.app_name,
            theme: app.config.theme
        };
        res.locals.url = rt.url;
        res.locals.moduleNavigations = [];
        req._url = rt.url;
        req.audit_object = {
            user: req.user ? req.user.username : "guest",
            created_on: moment().unix(),
            node: app.config.node
        }
        //bug. app is shared among requests, cannot store user on app.
        //app.user = req.user;
        
        req.db = app.db;
        res.locals.user = req.user;
        res.locals.moduleName = "";
        res.locals.appNavigations = app.navigation.build(req);

        if (req.query.hl) {
            req.session.locale = req.query.hl;
        } else {
            req.session.locale = req.session.locale || app.config.i18n.defaultLocale;
        }
        req.setLocale(req.session.locale);
        //set context here.
        app.attachContext({
            user: req.user
        }, next);
    });
    for(let i=0; i<modules.length; i++){
        //delete cache of this provider, so the new code take effect
        let _path = '../modules/' + modules[i];
        delete require.cache[require.resolve(_path)]
        const _module = require(_path);
        if ( typeof _module.init === 'function'){
            _module.init(app);
        }
        if (_module.models){
            for(let m of _module.models){
                let model = require(path.join(_path, 'models', m));
                app.db.register(m, model);
            }
        }
        //register actions, menu
        if (_module.permissions){
            app.auth.register(_module.name, _module.permissions);
        }
        if (_module.startpage){
            app.navigation.register({
                parent: 'root', id: _module.id, 
                text: _module.name, 
                any: _.values(_module.permissions).filter(p => p.exclude_navigation !== true), 
                url: _module.startpage,
                icon: _module.icon,
            });
        }
        if (_module.portalnav){
            app.portalnav.register(_module.portalnav);
        }
        root.router.use(_module.prefix, _module.router);
    }
    for(let i=0; i<modules.length; i++){
        let _path = '../modules/' + modules[i];
        const _module = require(_path);
        if ( typeof _module.loaded === 'function'){
            try{
                _module.loaded(app);
            }catch(e){
                app.logger.error({err: e.message, module: _module.name}, 'loaded hook failed');
            }
            
        }
    }
}

module.exports = {
    load,
    router: root.router
}