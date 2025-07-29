const config = require('../config'),
    DB = require('../core/db');

const Auth = require('../core/auth');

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
        const sql = `BEGIN;
        UPDATE lia_customer_payment SET customer = ${_line.to} WHERE customer = ${_line.from};
        UPDATE sale_order SET customer = ${_line.to} WHERE customer = ${_line.from};
        UPDATE sale_quotation SET customer = ${_line.to} WHERE customer = ${_line.from};
        UPDATE wh_inventory_buyer SET customer = ${_line.to} WHERE customer = ${_line.from};
        COMMIT;`;
        console.log(`Update from customer ${_line.from} to ${_line.to}`);
        await app.db.pool.query(sql);
        console.log('OK');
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
            const Line = app.db.getModel('wh.inventory.line');
            const lines = await app.db.pool.query(`SELECT t2.line_source as id, MAX(t3.ship_date) as ship_date
    FROM wh_inventory_line_out t2
    JOIN wh_inventory_line t3 ON t3.id = t2.line
    GROUP BY t2.line_source`);
            let c = 0;
            for(let line of lines.rows){
                let l = await Line.findById(line.id);
                if (l.updated_at < line.ship_date){
                    await app.db.pool.query({
                        text: 'update wh_inventory_line SET updated_at = $1 WHERE id = $2',
                        values: [line.ship_date, l.id]
                    });
                    c++;
                }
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