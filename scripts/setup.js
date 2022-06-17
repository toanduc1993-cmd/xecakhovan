const moment = require('moment');
const config = require('../config'),
    logger = require('template-core/services/logger'),
    DB = require('../core/db');

const Auth = require('../core/auth');
logger.init(config.log);
let app = {
    config: config
};
const user = {
    command: 'admin',
    desc: 'Them admin user',
    builder: (yargs) => yargs
        .option('username', {
            alias: 'u',
            desc: 'Username',
            type: 'string'
        })
        .option('password', {
            alias: 'p',
            desc: 'Password',
            type: 'string',
            default: '1'
        }),
    handler: async (argv) => {
        argv._handled = true
        try {
            const path = require('path'), fs = require('fs');
            let modules = ['system'];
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
            let account = app.db.getModel("user");
            let u = await account.write({
                username: argv.username,
                admin: true,
                name: argv.username,
                password: argv.password,
                email: `${argv.username}@webtemplate`,
                active: true,
                is_external: false
            }, { create_admin: true })
            console.log("user added", u);
        } catch (e) {
            console.error(e);
            process.exit(1);
        }
        process.exit(0);
    }
}

const database = {
    command: 'db',
    desc: 'Quan ly database',
    builder: yargs => {
        yargs.option('action', { type: 'string', alias: 'a', default: 'sync' })
            .option('model', { type: 'string', alias: 'm' })
            .option('module', { type: 'string', alias: 'M', desc: 'Sync/Init all models in a module' })
            .option('sync', { type: 'boolean', desc: 'Update datatable' })
            .option('init', { type: 'boolean', desc: 'Drop and create table' })
            .option('drop', { type: 'boolean', desc: 'Drop all table' })
    },
    handler: async (argv) => {
        argv._handled = true
        try {
            //load model in modules.
            const path = require('path'), fs = require('fs');
            let modules = app.config.modules;
            let models = [];
            if (argv.model) {
                models.push(argv.model);
            }

            for (let module of modules) {
                let _path = path.join("../modules", module);
                let _module = require(_path)
                if (_module.models) {
                    if (argv.module && argv.module == module) {
                        models = _module.models;
                    }
                    for (let file of _module.models) {
                        let _model = require(path.join(_path, 'models', file));
                        app.db.register(file, _model);
                    }

                }
            }
            if (argv.sync) {
                argv.action = "sync";
            } else if (argv.init) {
                argv.action = "init";
            } else if (argv.drop) {
                argv.action = "drop";
            }
            let remains = argv._.slice(1);
            switch (argv.action) {
                case "sync":
                    models = models.concat(remains);
                    if (models.length) {
                        for (let m of models) {
                            await app.db.getModel(m).sync();
                            console.log('Sync', m, 'OK');
                        }
                    } else {
                        await app.db.sync();
                    }
                    break;
                case "init-all":
                    await app.db.initialize();
                    break;
                case "init":
                    models = models.concat(remains);
                    if (models.length) {
                        let r = models.slice().reverse();
                        for (let m of r) {
                            await app.db.getModel(m)._drop();
                        }
                        for (let m of models) {
                            await app.db.getModel(m).init();
                        }
                    }
                    break;
                case "drop":
                    await app.db.drop();
                    break;
                case "insert-vn-province":
                    const script = require('./insert_location');
                    const address = app.db.getModel("res.address");
                    await script.run(address.entities);
                    break;
                case "build-category-tree":
                    const category = app.db.getModel('product.category.tree');
                    await category.update_all();
                    console.log('done');
                    break;
                case "test":
                    const _address = app.db.getModel("res.address");
                    let rs = await _address.write({
                        id: 0,
                        country: "vnm",
                        province: "",
                        district: "",
                        ward: "",
                        line1: "Không có",
                        province_id: 0,
                        district_id: 0,
                        ward_id: 0,
                        _insert: true
                    });
                    console.log(rs);
                    break;
            }
        } catch (e) {
            console.error(e);
            process.exit(1);
        }
        process.exit(0);
    }
}

const install = {
    command: 'install',
    desc: 'Install module',
    builder: yargs => {
        yargs.option('module', { type: 'string', alias: 'M', desc: 'module id' })
    },
    handler: async (argv) => {
        argv._handled = true
        try {
            //load model in modules.
            const path = require('path'), fs = require('fs');
            let modules = app.config.modules;
            let models = [];
            if (argv.model) {
                models.push(argv.model);
            }
            let _modules = {};
            for (let module of modules) {
                let _path = path.join("../modules", module);
                let _module = require(_path)
                _modules[module] = _module;
                if (_module.models) {
                    if (argv.module && argv.module == module) {
                        models = _module.models;
                    }
                    for (let file of _module.models) {
                        let _model = require(path.join(_path, 'models', file));
                        app.db.register(file, _model);
                    }

                }
            }
            let remains = argv._.slice(1);
            for (let module of remains) {
                if (_modules[module] && _modules[module].install) {
                    console.log("============= Installing", module, "=================");
                    await _modules[module].install(app.db);
                    console.log("OK")
                }
            }
        } catch (e) {
            console.error(e);
            process.exit(1);
        }
        process.exit(0);
    }
}

const btcom = {
    command: 'btcom <cmd>',
    desc: 'BTCOM v3 utils',
    builder: yargs => {
        yargs.positional('cmd', {
            choices: ['issue'],
            type: 'string',
            describe: 'Command'
        })
        .option('inventory-id', { type: 'number', alias: 'i', decs: 'Inventory id' })
    },
    handler: async (argv) => {
        argv._handled = true
        try {
            //load model in modules.
            const path = require('path'), fs = require('fs');
            let modules = app.config.modules;
            let models = [];
            if (argv.model) {
                models.push(argv.model);
            }
            let _modules = {};
            for (let module of modules) {
                let _path = path.join("../modules", module);
                let _module = require(_path)
                _modules[module] = _module;
                if (_module.models) {
                    if (argv.module && argv.module == module) {
                        models = _module.models;
                    }
                    for (let file of _module.models) {
                        let _model = require(path.join(_path, 'models', file));
                        app.db.register(file, _model);
                    }

                }
            }
            const BtcomV3 = require("../services/btcom_v3");
            const btcomv3 = new BtcomV3(app.config.btcom_v3);;
            const V3_DA_XUAT_KHO = 14;
            const V3_DA_NHAN_HANG = 18;
            const db = app.db;
            switch (argv.cmd) {
                case 'issue':
                    const Inv = db.getModel('wh.inventory', { user: { username: 'system', admin: true } });
                    let inv = await Inv.findById(argv.id);
                    if (inv.status == Inv.statuses.SHIPPED.id ||
                        inv.status == Inv.statuses.COMPLETED.id
                    ) {
                        const InvLine = db.getModel("wh.inventory.line");
                        //xuat tra hang
                        const Setting = db.getModel("res.setting");
                        const owner = await Setting.readInt("btcom.v3.owner", 0);
                        if (inv.owner == owner) {
                            let lines = await InvLine.search([
                                ['inventory', '=', inv.id],
                                '|', ['status', '=', InvLine.statuses.SHIPPED.id],
                                ['status', '=', InvLine.statuses.RECEIVED.id]
                            ], {
                                includes: ['product'],
                                fields: ['*', 'product.code']
                            });
                            if (inv.type == 23) {
                                if (inv.meta.return_from) {
                                    console.log("Tạo phiếu điều chỉnh");
                                    let oinv = await Inv.findById(inv.meta.return_from);
                                    btcomv3.modify_receive({
                                        code: oinv.meta.btcom_v3_receive_code,
                                        ref: inv.code,
                                        notes: inv.notes,
                                        destination: inv.destination,
                                        issue_date: lines[0].ship_date,
                                        items: lines.map(l => {
                                            return {
                                                product_code: l.product_code,
                                                price: l.price,
                                                quantity: l.qty_base
                                            }
                                        }),
                                        meta: {
                                            user: data.meta.user
                                        }
                                    }).then(res => {
                                        console.log(res.ok ? "OK": "Failed", res.message);
                                        if (res.ok) {
                                            if (!inv.meta) {
                                                inv.meta = {};
                                            }
                                            return Inv._write({
                                                id: inv.id,
                                                meta: Object.assign(inv.meta, { btcom_v3_code: res.code })
                                            })
                                        } else {
                                            db.log('system', 'Push v3.btcom Error', 'v3.btcom.error', res, inv.id);
                                        }
                                    })
                                }
                            } else {
                                //chi lay duoc chu hang cuoi cung ma thoi.
                                let destination_code = 'TONGKHOAO';
                                let destination = null;
                                let status = V3_DA_XUAT_KHO;
                                if (inv.operation == Inv.operations.INTERNAL.id) {
                                    destination = inv.destination;
                                    destination_code = null;
                                } else if (inv.meta && inv.meta.received_owner) {
                                    //day la truong hop doi chu hang.
                                    const Storer = db.getModel("wh.storer", { user: { username: 'system', admin: true } });
                                    const Owner = await Storer.findById(inv.meta.received_owner);
                                    destination_code = 'KHOAO_' + Owner.code;
                                    status = V3_DA_NHAN_HANG;
                                }
                                console.log("Tạo phiếu xuất", inv.code)
                                /**
                                 * Notes: truong hợp đổi chủ hàng thì trạng thái phiếu cần là đã nhận
                                 * trường hợp xuất điều chuyển bt thì trạng thái là đã xuất kho hàng đi đường.
                                 * trường hợp điều chuyển bình thường thì kho truyền cả kho đích và bên v3 sẽ lấy map
                                 */
                                btcomv3.create_issue({
                                    ref: inv.code,
                                    notes: inv.code + " " + (inv.notes || ''),
                                    source: inv.source,
                                    destination,
                                    destination_code,
                                    status,
                                    issue_date: lines[0].ship_date,
                                    items: lines.map(l => {
                                        return {
                                            product_code: l.product_code,
                                            price: l.price,
                                            quantity: l.qty_base
                                        }
                                    }),
                                    meta: {
                                        user: data.meta.user
                                    }
                                }).then(res => {
                                    console.log(res.ok ? "OK": "Failed", res.message);
                                    if (res.ok) {
                                        if (!inv.meta) {
                                            inv.meta = {};
                                        }
                                        return Inv._write({
                                            id: inv.id,
                                            meta: Object.assign(inv.meta, { btcom_v3_code: res.code })
                                        })
                                    } else {
                                        db.log('system', 'Push v3.btcom Error', 'v3.btcom.error', res, inv.id);
                                    }
                                })
                            }
                        }
                    }
                    break;
            }

        } catch (e) {
            console.error(e);
            process.exit(1);
        }
        process.exit(0);
    }
}

async function init() {
    try {
        app.auth = new Auth(app, app.config.security);
        app.log = require('template-core/services/logger');
        app.log.init(app.config.log);
        app.logger = app.log.getLogger('app');
        let db = new DB(app);
        await db.connect(app.config.database);
        app.db = db;

        const argv = require('yargs')
            .command(user)
            .command(database)
            .command(install)
            .command(btcom)
            .help()
            .wrap(null)
            .argv

        if (!argv._handled) { console.log("Nothing processed"); }

        //await db.disconnect();
    } catch (e) {
        throw e;
    }
    return "ok";
}

init();