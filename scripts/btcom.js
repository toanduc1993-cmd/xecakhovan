const moment = require('moment');
const config = require('../config'),
    DB = require('template-core/db');
const axios = require('axios'), fs = require('fs');
const core = require('template-core');

const Auth = require('template-core/auth');
const path = require('path');
let app = {
    config: config
};

const syncinv = {
    command: 'sync-inventory',
    desc: 'Trigger inventory sync',
    builder: yargs => {
        yargs.option('id', { type: 'number', desc: 'inventory id' })
    },
    handler: async (argv) => {
        argv._handled = true
        try {
            await app.db.createJob('btcomv3', {id: argv.id, user: 'lilog'}, {
                attempts: 5,
                jobId: `sync-btcom-inventory-${argv.id}`
            });
        } catch (e) {
            console.error(e);
            process.exit(1);
        }
        process.exit(0);
    }
}

const getjob = {
    command: 'jobs',
    desc: 'Get jobs',
    builder: yargs => {
        yargs.option('type', { type: 'array', desc: 'job type' })
    },
    handler: async (argv) => {
        argv._handled = true
        try {
            let jobs = await app.db.queue('btcomv3').getJobs(argv.type);
            for(let job of jobs){
                console.log(job.data, job.failedReason, job.attemptsMade);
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
        let _path = path.join("../modules", module);
        let _module = require(_path)
        if (_module.models) {
            for (let file of _module.models) {
                let _model = require(path.join(_path, 'models', file));
                app.db.register(file, _model);
            }
        }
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
        app.db.register('mro.address', require(path.resolve(__dirname + '/../modules/sale/models/mro.address.js')));
        app.db.register('sale.order.mro', require(path.resolve(__dirname + '/../modules/sale/models/sale.order.mro.js')));
        core.current_app = app;
        const Setting = db.getModel('res.setting');
        let config = await Setting.read_to_object('product.api');
        app.mro_client = axios.create({
            baseURL: config['product.api.mro.url'],
            headers: {
                'Authorization': 'Bearer '+ config['product.api.mro.access_token'],
            }
        });

        const argv = require('yargs')
            .command(syncinv)
            .command(getjob)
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