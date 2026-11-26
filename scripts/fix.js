const config = require('../config'),
    DB = require('../core/db');

const Auth = require('../core/auth');
const moment = require('moment');
const modulePath = require('../core/lib/module-path'); // "transport" → modules/transport; "@scope/tên" → gói npm
const customer_merge = require('../modules/warehouse/lib/customer-merge');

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
/**
 * Gộp khách hàng trùng qua CLI.
 *
 * Logic gộp nằm ở modules/warehouse/lib/customer-merge.js — DÙNG CHUNG với tính năng
 * "Gộp khách hàng trùng" trên web (Kho → Cấu hình → Gộp khách hàng trùng). Không viết lại
 * ở đây để hai đường không lệch nhau: bản CLI đời đầu chỉ remap 4 bảng trong khi thực tế
 * có hơn 20 FK trỏ tới wh_customer.
 *
 * File input: mỗi dòng một cặp `from to` (cách nhau bằng khoảng trắng/phẩy/tab), dòng đầu
 * là tiêu đề `from to` thì được bỏ qua.
 */
async function deduplicate_customer(argv) {
    if (!argv.csv) {
        throw new Error('csv file is required');
    }
    const fs = require('fs');
    const rows = customer_merge.parse_text(fs.readFileSync(argv.csv).toString());
    if (!rows.length) {
        console.log('Không có cặp nào trong file');
        return;
    }

    if (argv.dryRun) {
        const rs = await customer_merge.preview(app.db.pool, rows);
        for (const e of rs.errors) {
            console.log(`[BỎ QUA] ${e.message}`);
        }
        for (const pair of rs.pairs) {
            const tables = pair.tables.map(t => `${t.table}(+${t.remap}/-${t.removed})`).join(' ');
            if (pair.errors.length) {
                console.log(`[LỖI] ${pair.from} -> ${pair.to}: ${pair.errors.join('; ')}`);
            } else {
                console.log(`[OK] ${pair.from} -> ${pair.to}: ${tables || 'không có dữ liệu tham chiếu'}`);
            }
        }
        return;
    }

    const rs = await customer_merge.merge(app.db.pool, rows, {username: 'script'});
    for (const e of rs.errors) {
        console.log(`[BỎ QUA] ${e.message}`);
    }
    for (const item of rs.success) {
        console.log(`[OK] ${item.from} -> ${item.to}: chuyển ${item.total_remap} dòng, xoá ${item.total_removed} dòng trùng`);
    }
    for (const item of rs.failed) {
        console.log(`[LỖI] ${item.from} -> ${item.to}: ${item.message}`);
    }
    console.log(`Tổng: ${rs.success.length} thành công, ${rs.failed.length} thất bại`);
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
            .option('dry-run', { type: 'boolean', desc: 'Chỉ xem trước, không ghi (dùng với --de-duplicate)' })
    },
    handler: async (argv) => {
        argv._handled = true;
        try {
            //load model in modules.
            const path = require('path');
            let modules = app.config.modules;
            for (let module of modules) {
                let _path = modulePath.resolve(module);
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
                let _path = modulePath.resolve(module);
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
                let _path = modulePath.resolve(module);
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