const moment = require('moment');
const modulePath = require('../core/lib/module-path'); // "transport" → modules/transport; "@scope/tên" → gói npm
let config = require('../config'),
logger = require('template-core/services/logger'),
DB = require('template-core/db');

const Auth = require('template-core/auth');
config.log.path = 'console';
logger.init(config.log);
let app = {
    config: config
};
const user = {
    command: 'cn',
    desc: 'Cap nhat cong no',
    builder: (yargs) => yargs
        .option('date', {
            desc: 'Ngày (yyyy-mm-dd)',
            type: 'string'
        })
        .option('amount', {
            alias: 'a',
            desc: 'Giá trị',
            type: 'number'
        })
        .option('owner', {
            alias: 'o',
            desc: 'Chủ hàng',
            type: 'string'
        })
        .option('customer', {
            alias: 'c',
            desc: 'Khách hàng',
            type: 'string'
        }).option('delete', {
            desc: 'Xoa',
            type: 'boolean'
        }),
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
            let date = moment(argv.date, 'YYYY-MM-DD').endOf('date');
            const Storer = app.db.getModel('wh.storer', {user: {username: 'system', admin: true}});
            const Customer = app.db.getModel('wh.customer');
            const Order = app.db.getModel('sale.order', {user: {username: 'system', admin: true}});
            const Inv = app.db.getModel('wh.inventory', {user: {username: 'system', admin: true}});
            let owner = await Storer.findOne([['code', '=', argv.owner]]);
            let customer = await Customer.findOne([['code', '=', argv.customer]]);
            //create Virtual order and inventory so that we can create liability
            let code = `DH.${date.format('YYMM')}.${owner.code}-${customer.id}`;
            let order = await Order.first([['code', '=', code]]);
            if (!order){
                order = await Order._write({
                    code,
                    customer: customer.id,
                    status: 80,
                    payment_method: 1,
                    payment_status: 1,
                    discount: 0,
                    discount_rate: 0,
                    sale_price: 24,
                    created_by: 'system',
                    owner: owner.id,
                    notes: 'Đơn hàng ảo để điều chỉnh công nợ',
                    total_cost: 0,
                    total_receivable: 0,
                    received: 0,
                    cod_amount: 0,
                    shipping_mobile: '000000000'
                });
            }
            let code_inv = `OUT.${date.format('YYMM')}.${owner.code}-${customer.id}`;
            let inv = await Inv.first([['code', '=', code_inv]]);
            if (!inv){
                inv = await Inv._write({
                    owner: owner.id,
                    source: 1,
                    destination: 1,
                    code: code_inv,
                    reference: code,
                    effective_date: new Date(),
                    planned_date: new Date(),
                    delivery_date: new Date(),
                    status: 30,
                    notes: 'Phiếu ảo để điều chỉnh công nợ',
                    operation: 2,
                    state: 0,
                    supplier: 1,
                    createdby: 'system',
                    type: 20
                })
            }
            const Lia = app.db.getModel('sale.liability', {user: {username: 'system', admin: true}});
            if (argv.delete === true){
                let rm = await Lia.remove([['sale_order', '=', order.id], ['inventory', '=', inv.id]]);
                console.log("removed", rm.rowCount);
            }
            if (argv.amount > 0){
            let lia = await Lia.write({
                "owner": owner.id,
                "notes": "Điều chỉnh công nợ theo yêu cầu",
                "sale_order": order.id,
                "inventory": inv.id,
                "lines": [
                  {
                    "code": "-",
                    "name": "Điều chỉnh trực tiếp",
                    "quantity": 1,
                    "unit": "",
                    "price": argv.amount,
                    "vat": 0,
                    "discount": 0,
                    "discount_rate": 0,
                    "owner": owner.id,
                  }
                ],
                "collected_amount": 0,
                "amount": argv.amount,
                "status": 10,
                effective_date: date.toDate(),
              })
             }
        }catch(e){
            console.error(e);
            process.exit(1);
        }
        process.exit(0);
    }
}

const removecustomer = {
    command: 'remove-customer',
    desc: 'Xóa khách hàng',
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
            const Customer = app.db.getModel('wh.customer');
            for(let a of argv._.slice(1)){
                let r =  await Customer.remove([['code', '=', a]]);
                console.log('remove', a, r.rowCount);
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
        app.config.log.path = 'console';
        app.config.env = 'development';
        app.log.init(app.config.log);
        app.logger = app.log.getLogger('app');
        let db = new DB(app);
        await db.connect(app.config.database);
        app.db = db;
        
        const argv = require('yargs')
        .command(user)
        .command(removecustomer)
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