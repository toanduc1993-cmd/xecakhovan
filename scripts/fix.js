const config = require('../config'),
    DB = require('../core/db');

const Auth = require('../core/auth');
const moment = require('moment');

let app = {
    config: config,
    getContext: function () {
        return {
            user: {
                username: 'script',
                admin: true
            }
        }
    }
};
async function deduplicate_customer(argv) {
    /**
    dms.lilog.customer
    sale.customer.group.member
    sale.promo.customer
     */
    if (!argv.csv) {
        throw new Error('csv file is required');
    }
    const fs = require('fs');
    const data = fs.readFileSync(argv.csv);
    const lines = data.toString().split(/\r?\n/);
    const headers = lines.shift().split(/\s/);
    for (let line of lines) {
        let p = line.split(/\s/);
        let _line = {};
        for (let i = 0; i < headers.length; i++) {
            _line[headers[i]] = p[i];
        }
        if (!_line.from || !_line.to) {
            continue;
        }
        const fromId = Number.parseInt(_line.from, 10);
        const toId = Number.parseInt(_line.to, 10);
        if (!Number.isInteger(fromId) || !Number.isInteger(toId) || fromId <= 0 || toId <= 0) {
            console.log(`Skip invalid id pair from=${_line.from} to=${_line.to}`);
            continue;
        }
        console.log(`Update from customer ${fromId} to ${toId}`);
        const client = await app.db.pool.connect();
        try {
            await client.query('BEGIN');
            await client.query('UPDATE lia_customer_payment SET customer = $1 WHERE customer = $2', [toId, fromId]);
            await client.query('UPDATE sale_order SET customer = $1 WHERE customer = $2', [toId, fromId]);
            await client.query('UPDATE sale_quotation SET customer = $1 WHERE customer = $2', [toId, fromId]);
            await client.query('UPDATE wh_inventory_buyer SET customer = $1 WHERE customer = $2', [toId, fromId]);
            await client.query('UPDATE wh_customer SET active=false WHERE id = $1', [fromId]);
            await client.query('COMMIT');
            console.log('OK');
        } catch (e) {
            await client.query('ROLLBACK');
            throw e;
        } finally {
            client.release();
        }
    }
}
async function gen_new_code(argv) {
    if (!argv.csv) {
        throw new Error('csv file is required');
    }
    const fs = require('fs');
    const data = fs.readFileSync(argv.csv);
    const lines = data.toString().split(/\r?\n/);
    const headers = lines.shift().split(/\s/);
    const Customer = app.db.getModel('wh.customer');
    const Sequence = await app.db.getModel('res.sequence');
    let sequence = await Sequence.findById('wh.customer');
    for (let line of lines) {
        let p = line.split(/\s/);
        let _line = {};
        for (let i = 0; i < headers.length; i++) {
            _line[headers[i]] = p[i];
        }
        if (!_line.id) {
            continue;
        }
        const cust = await Customer.findById(_line.id);
        let new_code = await Sequence.generate(sequence, cust);
        console.log('Gen new code for customer ' + cust.code);
        await Customer._write({
            id: _line.id,
            code: new_code,
            meta: {
                orignal_code: cust.code
            }
        });
    }
}
const database = {
    command: 'customer',
    desc: 'Quản ly khách hàng',
    builder: yargs => {
        yargs.option('de-duplicate', { type: 'boolean', desc: 'Gộp khách hàng trùng' })
            .option('generate-code', { type: 'boolean', desc: 'Sinh mã khách hàng mới' })
            .option('csv', { type: 'string', desc: 'Input csv file' })
    },
    handler: async (argv) => {
        argv._handled = true;
        try {
            //load model in modules.
            const path = require('path');
            let modules = app.config.modules;
            for (let module of modules) {
                let _path = path.join("../modules", module);
                let _module = require(_path)
                if (_module.models) {
                    for (let file of _module.models) {
                        let _model = require(path.join(_path, 'models', file));
                        app.db.register(file, _model);
                    }
                }
            }
            if (argv.deDuplicate) {
                await deduplicate_customer(argv);
            } else if (argv.generateCode) {
                await gen_new_code(argv);
            }
            process.exit(0);
        } catch (e) {
            console.error(e);
            argv._error = true;
        }
    }
}


const instock_date = {
    command: 'instockdate',
    desc: 'Ngày tồn kho cuối cùng',
    builder: yargs => {
    },
    handler: async (argv) => {
        argv._handled = true;
        try {
            //load model in modules.
            const path = require('path');
            let modules = app.config.modules;
            for (let module of modules) {
                let _path = path.join("../modules", module);
                let _module = require(_path)
                if (_module.models) {
                    for (let file of _module.models) {
                        let _model = require(path.join(_path, 'models', file));
                        app.db.register(file, _model);
                    }
                }
            }
            //lấy các dòng đã hết tồn kho.
            const lines = await app.db.pool.query(`SELECT 
                t1.id, 
                t1.qty_base, 
                sum(case when t3.ship_date is not null and t3.status <> 9 then t2.quantity else 0 end), 
                max(t3.ship_date) 
            FROM wh_inventory_line t1 
            JOIN wh_inventory_line_out t2 ON t1.id = t2.line_source
            JOIN wh_inventory_line t3 ON t3.id = t2.line 
            WHERE t1.location IS NOT NULL and t1.qty_instock<= 0 
            GROUP BY t1.id;`);
            let c = 0;
            let progress = 0;
            for(let line of lines.rows){
                let date = moment().add(2400, 'year').toDate();
                if (line.qty_base == line.sum){
                    date = line.max;
                }
                await app.db.pool.query({
                    text: 'update wh_inventory_line SET last_instock_date = $1 WHERE id = $2',
                    values: [date, line.id]
                });
                c++;
                let percent = Math.floor(c * 1000 / lines.rows.length) / 10;
                if (percent > progress){
                    progress = percent;
                    console.log(`${percent}%`);
                }
            }
            console.log("updated ", c);
            process.exit(0);
        } catch (e) {
            console.error(e);
            argv._error = true;
        }
    }
}

const update_hold = {
    command: 'update_hold',
    desc: 'Cập nhật ngày tồn kho của các sản phẩm bị tạm giữ',
    builder: yargs => {
        
    },
    handler: async (argv) => {
        argv._handled = true;
        try {
            //load model in modules.
            const path = require('path');
            let modules = app.config.modules;
            for (let module of modules) {
                let _path = path.join("../modules", module);
                let _module = require(_path)
                if (_module.models) {
                    for (let file of _module.models) {
                        let _model = require(path.join(_path, 'models', file));
                        app.db.register(file, _model);
                    }
                }
            }
            const lines = await app.db.pool.query(`SELECT t3.line_source
                FROM wh_inventory_line t1 
                JOIN wh_inventory t2 ON t1.inventory = t2.id
                JOIN wh_inventory_line_out t3 ON t3.line = t1.id
                WHERE t1.status = 9 AND t2.status <> 99`);
            let c = 0;
            let date = moment().add(2400, 'year').toDate();
            for(let line of lines.rows){
                console.log(line);
                await app.db.pool.query({
                    text: 'update wh_inventory_line SET last_instock_date = $1 WHERE id = $2',
                    values: [date, line.line_source]
                });
                c++;
            }
            console.log("update ", c);
            process.exit(0);
        } catch (e) {
            console.error(e);
            argv._error = true;
        }
    }
}

async function init() {
    try {
        app.auth = new Auth(app, app.config.security);
        app.log = require('template-core/services/logger');
        app.log.init( {
            path: "console",
            rotate: false,
            level: 'debug', //One of 'fatal', 'error', 'warn', 'info', 'debug', 'trace' or 'silent'.
        });
        app.logger = app.log.getLogger('app');
        let db = new DB(app);
        await db.connect(app.config.database);
        app.db = db;

        const argv = await require('yargs')
            .command(database)
            .command(instock_date)
            .command(update_hold)
            .help()
            .wrap(null)
            .argv

        if (!argv._handled) { console.log("Nothing processed"); }

        //await db.disconnect();
        // if (argv._error){
        //     process.exit(1)
        // }else{
        //     process.exit(0);
        // }
    } catch (e) {
        throw e;
    }
    return "ok";
}

init();