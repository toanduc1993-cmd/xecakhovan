const moment = require('moment');
const modulePath = require('../core/lib/module-path'); // "transport" → modules/transport; "@scope/tên" → gói npm
const config = require('../config'),
logger = require('template-core/services/logger'),
DB = require('template-core/db');

const Auth = require('template-core/auth');
logger.init(config.log);
let app = {
    config: config
};

async function init(){
    try{
        app.auth = new Auth(app, app.config.security);
        app.log = require('template-core/services/logger');
        app.log.init(app.config.log);
        app.logger = app.log.getLogger('app');
        let db = new DB(app);
        await db.connect(app.config.database);
        app.db = db;
        //load model in modules.
        const path = require('path'), fs = require('fs');
        let modules = app.config.modules;
        for(let module of modules){
            let _path = modulePath.resolve(module);
            let _module = require(_path)
            if (_module.models){
                for(let file of _module.models){
                    let _model = require(path.join(_path, 'models' ,file));
                    app.db.register(file, _model);
                }
            }
        }

        const Source = db.getModel('pu.source');

        //let r = await Source.from_sale();
        //let r = await Source.count_purchasing();
        let r = await Source.from_limit({});
        
        console.log(r);

        process.exit(0);

    }catch(e){
        console.log(e);
        process.exit(1);
    }
    return "ok";
}

init();