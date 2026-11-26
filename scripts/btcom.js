const moment = require('moment');
const modulePath = require('../core/lib/module-path'); // "transport" → modules/transport; "@scope/tên" → gói npm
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
            await app.db.createJob('btcomv3', {id: argv.id, meta: {user: 'lilog'}}, {
                attempts: 5,
                jobId: `sync-btcom-inventory-${argv.id}`,
                removeOnFail: true,
                removeOnComplete: true,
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
                console.log(await job.getState());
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
        core.current_app = app;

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