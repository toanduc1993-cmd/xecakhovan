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

const pull = {
    command: 'pull',
    desc: 'Khởi tạo danh sách sản phẩm',
    builder: yargs => {
        yargs.option('supplier', {type: 'number', alias: 's', required: true})
             .option('category', {type: 'number', alias: 'c'})
    },
    handler: async (argv) => {
        argv._handled = true
        try{
            //load model in modules.
            const path = require('path'), fs = require('fs');
            let modules = app.config.modules;
            let models = [];
            for(let module of modules){
                let _path = modulePath.resolve(module);
                let _module = require(_path)
                if (_module.models){
                    if (argv.module && argv.module == module){
                        models = _module.models;
                    }
                    for(let file of _module.models){
                        let _model = require(path.join(_path, 'models' ,file));
                        app.db.register(file, _model);
                    }
                    
                }
            }
            //
            async function fetch(page){
                return new Promise((resolve, reject) => {
                    request({
                        url: 'https://super-mro.com/api/v1/a/products/post',
                        method: 'POST',
                        json: {
                            "pagesize": 500,
                            "page": page,
                            "query": "",
                            "orderby": "td",
                            "attr": [],
                            "manufacturers": []	
                        }
                    }, (err, response, body)=> {
                        if (err){
                            reject(err);
                        }else{
                            resolve(body);
                        }
                    })
                })
            }

            const CrawlMap = app.db.getModel("product.crawlmap");
            const Product = app.db.getModel("product");
            const ProductPriceHistory = app.db.getModel("product.price.history");

            const supplier = argv.supplier;

            //loop
            page = 1;
            while(true){
                let result = await fetch(page);
                //stop when there is no more product
                if (result.products.length <= 0 || page > result.page_count){
                    break;
                }
                page++;
                for(let p of result.products){
                    //check if this product is add before.
                    let hasmap = await CrawlMap.count([['supplier', '=', supplier], ['source_id', '=', p.code]]);
                    if (hasmap > 0){
                        continue;
                    }
                    
                    let _client = await app.db.pool.connect();
                    try{
                        await _client.query("BEGIN");
                        //create product
                        let product = await Product.write({
                            name: p.name,
                            code: 'M' + p.code,
                            category_id: argv.category,
                            purchasable: false,
                            salable: false,
                            list_price: p.price_raw,
                            cost_price: p.price_raw
                        }, {_client})
                        let price = await ProductPriceHistory.write({
                            product: product.id,
                            supplier,
                            price: p.price_raw,
                            start_date: new Date()
                        }, {_client})
                        let map = await CrawlMap.write({
                            product: product.id,
                            supplier,
                            source_id: p.code,
                            url: 'https://super-mro.com' + p.url
                        }, {_client})

                        await _client.query("COMMIT");
                        _client.emit('committed');
                        console.log("Add product", p.name, p.url, ": ok");
                    }catch (e) {
                        console.log("rollback", e);
                        await _client.query("ROLLBACK");
                    } finally {
                        _client.release();
                    }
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
        
        const argv = require('yargs')
        .command(pull)
        .help()
        .wrap(null)
        .argv
        
        if (!argv._handled) { console.log("Nothing processed"); }

        //await db.disconnect();
    }catch(e){
        throw e;
    }
    return "ok";
}

init();