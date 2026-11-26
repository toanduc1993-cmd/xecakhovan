const moment = require('moment');
const modulePath = require('../core/lib/module-path'); // "transport" → modules/transport; "@scope/tên" → gói npm
const config = require('../config'),
logger = require('template-core/services/logger'),
DB = require('template-core/db');

const Auth = require('template-core/auth');
logger.init(config.log);
let app = {
    config: config,
    getContext(){
        return {
            user: {admin: true, username: 'System'}
        }
    }
};
const user = {
    command: 'sync',
    desc: 'Cap nhat enum',
    builder: (yargs) => yargs,
    handler: async (argv) => {
        argv._handled = true
        try{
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
            //
            const Storer = app.db.getModel('wh.storer');
            const Enum = app.db.getModel('res.enum');

            let storers = await Storer._search([]);
            for(let storer of storers){
                await Enum.write({id: `wh.printable.ship.${storer.id}`,evalue: `wh.printable.ship.${storer.id}`,name: `${storer.code} - Phiếu xuất`, module: 'warehouse',category: Enum.categories.PRINTABLE,description: ""},{write_only: true});
                await Enum.write({id: `wh.printable.receive.${storer.id}`,evalue: `wh.printable.receive.${storer.id}`,name: `${storer.code} - Phiếu nhập`, module: 'warehouse',category: Enum.categories.PRINTABLE,description: ""},{write_only: true});
                await Enum.write({id: `wh.printable.internal.${storer.id}`,evalue: `wh.printable.internal.${storer.id}`,name: `${storer.code} - Điều chuyển`, module: 'warehouse',category: Enum.categories.PRINTABLE,description: ""},{write_only: true});
                await Enum.write({id: `sale.quotation.print.${storer.id}`,evalue: `sale.quotation.${storer.id}`,name: `${storer.code} - Báo giá`, module: 'sale',category: Enum.categories.PRINTABLE,description: ""},{write_only: true});
                await Enum.write({id: `sale.order.return.print.${storer.id}`,evalue: `sale.order.return.${storer.id}`,name: `${storer.code} - Trả hàng bán`, module: 'sale',category: Enum.categories.PRINTABLE,description: ""},{write_only: true});
                await Enum.write({id: `sale.order.print.${storer.id}`,evalue: `sale.order.${storer.id}`,name: `${storer.code} - Đơn hàng`, module: 'sale',category: Enum.categories.PRINTABLE,description: ""},{write_only: true});
                await Enum.write({id: `pu.order.return.print.${storer.id}`,evalue: `pu.order.return.${storer.id}`,name: `${storer.code} - Trả hàng mua`, module: 'pu',category: Enum.categories.PRINTABLE,description: ""},{write_only: true});
                await Enum.write({id: `pu.order.print.${storer.id}`,evalue: `pu.order.${storer.id}`,name: `${storer.code} - Đơn mua`, module: 'pu',category: Enum.categories.PRINTABLE,description: ""},{write_only: true});
            }

            //Mẫu in báo cáo tồn kho theo giá trị (không theo chủ hàng).
            await Enum.write({id: `wh.report.instock_po`,evalue: `wh.report.instock_po`,name: `Tồn kho theo giá trị (giá PO)`, module: 'warehouse',category: Enum.categories.PRINTABLE,description: ""},{write_only: true});
            await Enum.write({id: `wh.report.instock_list`,evalue: `wh.report.instock_list`,name: `Tồn kho theo giá trị (giá niêm yết)`, module: 'warehouse',category: Enum.categories.PRINTABLE,description: ""},{write_only: true});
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
        .command(user)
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