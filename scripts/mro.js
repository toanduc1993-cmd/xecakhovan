const moment = require('moment');
const modulePath = require('../core/lib/module-path'); // "transport" → modules/transport; "@scope/tên" → gói npm
const config = require('../config'),
    DB = require('template-core/db');
const axios = require('axios'), fs = require('fs');
const core = require('template-core');

const Auth = require('template-core/auth');
const path = require('path');
let app = {
    config: config,
    getContext: function(){
        return {
            user: {username: 'system', admin: true}
        }
    }
};

const map_province = {
    command: 'map-tinh',
    desc: 'Map Tinh',
    builder: yargs => {
        yargs.option('output', { type: 'string', alias: 'o', desc: 'output file' })
        .option('verbose', {type: 'boolean', alias: 'v', desc: 'verbose output', default: false})
    },
    handler: async (argv) => {
        argv._handled = true
        try {
            if (argv.verbose){
                app.logger.level('debug');
            }
            let res = await app.mro_client.get('/api/provinces');
            let mro_provinces = res.data;
            const AddressEntity = app.db.getModel('res.address.entity');
            let found = 0, notmatch = 0;
            for(let pr of mro_provinces){
                let provinces = await AddressEntity.search([['parent', '=', 'NULL'], ['name', 'ilike', pr.name]]);
                if (provinces.length == 1){
                    found++;
                    pr.lilog_id = provinces[0].id;
                }else if (provinces.length < 1){
                    console.log('not found', pr)
                    notmatch++;
                }else if (provinces.length > 1){
                    console.log('multiple match', pr, provinces)
                }
            }
            console.log('total', mro_provinces.length, 'match', found);
            if (mro_provinces.length == found){
                fs.writeFileSync(argv.output, JSON.stringify(mro_provinces))
            }
        } catch (e) {
            console.error(e);
            process.exit(1);
        }
        process.exit(0);
    }
}

const map_distritct = {
    command: 'map-huyen',
    desc: 'Map Quan/Huyen',
    builder: yargs => {
        yargs.option('output', { type: 'string', alias: 'o', desc: 'output file' })
        .option('province', { type: 'string', alias: 'p', desc: 'provinces' })
        .option('verbose', {type: 'boolean', alias: 'v', desc: 'verbose output', default: false})
    },
    handler: async (argv) => {
        argv._handled = true;
        const predefine_map = {
            769: 616, //Thủ đức
            447: 389, //Huyen Ky Anh
            449: 391, //Thi Xa Ky Anh
            723: 591, //Thi Xa Tan Uyen
            760: 614,
            817: 655,
            820: 658,
            850: 680,
            851: 681,
            866: 690,
            873: 697,
            868: 692,
            870: 694,
            936: 743,
            937: 744,
        }
        try {
            if (argv.verbose){
                app.logger.level('debug');
            }
            let res = await app.mro_client.get('/api/districts');
            let mro = res.data;
            const provinces = require(path.resolve(argv.province));
            const AddressEntity = app.db.getModel('res.address.entity');
            let found = 0, notmatch = 0, mutli = 0;
            for(let w of mro){
                let province = provinces.find(p => p.id == w.province_id);
                
                if (w.name == 'Quy Nhơn'){
                    w.name = 'Qui Nhơn';
                }
                let wards = await AddressEntity.search([['parent', '=', province.lilog_id], ['name', 'ends', w.name]]);
                if (predefine_map[w.id]){
                    wards = wards.filter(wa => wa.id == predefine_map[w.id]);
                }

                if (wards.length == 1){
                    found++;
                    w.lilog_id = wards[0].id;
                    w.province_name = province.name;
                }else if (wards.length < 1){
                    console.log('not found', w)
                    notmatch++;
                }else if (wards.length > 1){
                    console.log('multiple match', w.id, w.name)
                    for(let wa of wards){
                        console.log(w.id, wa.id, wa.prefix, wa.name)
                    }
                    mutli++;
                }
            }
            console.log('total', mro.length, 'match', found, 'not match', notmatch, 'multi', mutli);
            if (argv.output){
                fs.writeFileSync(argv.output, JSON.stringify(mro))
            }
        } catch (e) {
            console.error(e);
            process.exit(1);
        }
        process.exit(0);
    }
}

const map_xa = {
    command: 'map-xa',
    desc: 'Map Xa',
    builder: yargs => {
        yargs.option('output', { type: 'string', alias: 'o', desc: 'output file' })
        .option('district', { type: 'string', alias: 'd', desc: 'huyen' })
        .option('create-only', {type: 'boolean', alias: 'c', desc: 'verbose output', default: false})
        .option('verbose', {type: 'boolean', alias: 'v', desc: 'verbose output', default: false})
    },
    handler: async (argv) => {
        argv._handled = true
        try {
            if (argv.verbose){
                app.logger.level('debug');
            }
            let res = await app.mro_client.get('/api/wards');
            let mro = res.data;
            const provinces = require(path.resolve(argv.district));
            const AddressEntity = app.db.getModel('res.address.entity');
            const Map = app.db.getModel('mro.address');
            let found = 0, notmatch = 0, mutli = 0;
            for(let w of mro){
                if (argv['create-only']){
                    let exist = await Map.first([['id', '=', w.id]]);
                    if (exist) continue;
                }
                let district = provinces.find(p => p.id == w.district_id);
                w.province_id = district.province_id;
                w.district_name = district.name;
                w.province_name = district.province_name;
                let wards = await AddressEntity.search([['parent', '=', district.lilog_id], ['name', 'ends', ' '+w.name]]);
                if (wards.length == 1){
                    found++;
                    w.lilog_id = wards[0].id;
                    await Map.write({
                        id: w.id,
                        lilog_id: w.lilog_id
                    });
                }else if (wards.length < 1){
                    console.log('not found', w)
                    notmatch++;
                }else if (wards.length > 1){
                    console.log('multiple match', w.id, w.name)
                    for(let wa of wards){
                        console.log(w.id, wa.id, wa.prefix, wa.name)
                    }
                    mutli++;
                }
            }
            console.log('total', mro.length, 'match', found, 'not match', notmatch, 'multi', mutli);
            if (argv.output){
                fs.writeFileSync(argv.output, JSON.stringify(mro))
            }
        } catch (e) {
            console.error(e);
            process.exit(1);
        }
        process.exit(0);
    }
}

function load_all_models(){
    let modules = app.config.modules;
    let models = [];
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
}

const pull_order = {
    command: 'pull-orders',
    desc: 'Lấy đơn hàng',
    builder: yargs => {
        yargs.option('output', { type: 'string', alias: 'o', desc: 'output file' })
        .option('verbose', {type: 'boolean', alias: 'v', desc: 'verbose output', default: false})
    },
    handler: async (argv) => {
        argv._handled = true
        try {
            if (argv.verbose){
                app.logger.level('debug');
            }
            load_all_models();

            const Order = app.db.getModel('mro.sale.order');
            console.log('sync order');
            await Order._do_sync_orders();
        } catch (e) {
            console.error(e);
            process.exit(1);
        }
        process.exit(0);
    }
}

const update_order = {
    command: 'update-order',
    desc: 'update đơn hàng',
    builder: yargs => {
        yargs.option('order', { type: 'number', alias: 'o', desc: 'order id', required: true })
        .option('verbose', {type: 'boolean', alias: 'v', desc: 'verbose output', default: false})
    },
    handler: async (argv) => {
        argv._handled = true
        try {
            if (argv.verbose){
                app.logger.level('debug');
            }
            load_all_models();

            const MROClient = require('../services/mro_sudo');
            const Order = app.db.getModel('sale.order', {user: {username: 'system', admin: true}});
            const Map = app.db.getModel('mro.sale.order');

            let client = await MROClient.create_instance(app.db);
            let order = await Order.findById(argv.order);
            if (order.meta && order.meta.mro_order_id){
                app.logger.debug({
                    id: order.meta.mro_order_id,
                    status: Map.to_mro_status(order.status),
                    payment_status: Map.to_mro_payment_status(order.payment_status),
                }, 'update')
                await client.update_order({
                    id: order.meta.mro_order_id,
                    status: Map.to_mro_status(order.status),
                    payment_status: Map.to_mro_payment_status(order.payment_status),
                })
                console.log("Update completed")
            }else{
                console.log('Not a MRO order');
            }
            
        } catch (e) {
            console.error(e.message);
            process.exit(1);
        }
        process.exit(0);
    }
}

const export_xa = {
    command: 'export',
    desc: 'Xuất danh sách xã',
    builder: yargs => {
        yargs.option('output', { type: 'string', alias: 'o', desc: 'output file' })
        .option('verbose', {type: 'boolean', alias: 'v', desc: 'verbose output', default: false})
    },
    handler: async (argv) => {
        argv._handled = true
        try {
            if (argv.verbose){
                app.logger.level('debug');
            }
            const AddressEntity = app.db.getModel('res.address.entity');
            let rows = [];
            let provinces = await AddressEntity.search([['parent', '=', 'NULL']]);
            for(let province of provinces){
                let districts = await AddressEntity.search([['parent', '=', province.id]]);
                for(let district of districts){
                    let wards = await AddressEntity.search([['parent', '=', district.id]]);
                    for(let ward of wards){
                        rows.push({
                            id: ward.id,
                            name: ward.name,
                            prefix: ward.prefix,
                            district_name: district.name,
                            district_id: district.id,
                            district_prefix: district.prefix,
                            province_name: province.name,
                            province_id: province.id
                        })
                    }
                }
            }
            if (argv.output){
                fs.writeFileSync(argv.output, JSON.stringify(rows))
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
        app.logger.level('info')
        let db = new DB(app);
        await db.connect(app.config.database);
        app.db = db;
        app.db.register('mro.address', require(path.resolve(__dirname + '/../modules/integ-mro/models/mro.address.js')));
        app.db.register('mro.sale.order', require(path.resolve(__dirname + '/../modules/integ-mro/models/mro.sale.order.js')));
        core.current_app = app;
        const Setting = db.getModel('res.setting');
        let config = await Setting.read_to_object('integ.mro');
        app.mro_client = axios.create({
            baseURL: config['integ.mro.url'],
            headers: {
                'Authorization': 'Bearer '+ config['integ.mro.access_token'],
            }
        });

        const argv = require('yargs')
            .command(map_province)
            .command(map_distritct)
            .command(map_xa)
            .command(export_xa)
            .command(pull_order)
            .command(update_order)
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