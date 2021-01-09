const moment = require('moment');
const config = require('../config'),
request = require('request'),
logger = require('template-core/services/logger'),
DB = require('template-core/db');

const Auth = require('template-core/auth');
logger.init(config.log);
let app = {
    config: config
};

const pull = {
    command: 'map',
    desc: 'Tao map san pham tu kiot viet',
    builder: yargs => {
        yargs.option('json', {type: 'string', alias: 'j', required: true})
             .option('thirdparty', {type: 'string', alias: 'p', required: true})
    },
    handler: async (argv) => {
        const Product = app.db.getModel('product');
        const Map = app.db.getModel('wh.3rd_product');
        argv._handled = true
        try{
            let data = require(argv.json);
            for(let item of data){
                try{
                    let exist = await Map.get_product_id(argv.thirdparty, item.code);
                    if (!exist){
                        //hien tai ma sp kiot viet va ma logistic trung nhau
                        let product = await Product.findOne([['code', '=', item.code]]);
                        await Map.write({
                            third_party: argv.thirdparty,
                            product: product.id,
                            other_product_id: item.code
                        });
                    }
                }catch(e){
                    console.log(e);
                }
            }
        }catch(e){
            console.error(e);
            process.exit(1);
        }
        process.exit(0);
    }
}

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
            let _path = path.join("../modules", module);
            let _module = require(_path)
            if (_module.models){
                for(let file of _module.models){
                    let _model = require(path.join(_path, 'models' ,file));
                    app.db.register(file, _model);
                }
            }
        }

        const argv = require('yargs')
        .command(pull)
        .help()
        .wrap(null)
        .argv
        
        if (!argv._handled) { console.log("Nothing processed"); }

    }catch(e){
        throw e;
    }
    return "ok";
}

init();