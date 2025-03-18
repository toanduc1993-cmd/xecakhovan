const moment = require('moment');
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
    command: 'job',
    desc: 'Cap nhat cong no',
    builder: (yargs) => yargs
        .option('id', {
            desc: 'Job ID',
            type: 'string'
        })
        .option('state', {desc: 'Job state', type: 'string'})
        .option('queue', {
            desc: 'Queue',
            type: 'string'
        }).option('remove', {
            desc: 'Remove',
            type: 'boolean'
        }).option('drain', {
            desc: 'Drain queue',
            type: 'boolean'
        }),
    handler: async (argv) => {
        argv._handled = true
        try{
            if (argv.drain){
                let queue = await app.db.queue(argv.queue);
                //await queue.empty();
                //xóa job trên 5s
                console.log('forcefully clean queue');
                await queue.obliterate({force: true});
            }
            if (argv.id){
                let job = await app.db.queue(argv.queue).getJob(argv.id);
                if (!job){
                    console.log("no job");
                }else{
                    console.log(job.id);
                    console.log(job.data, job.stacktrace, job.failedReason, job.returnvalue);
                    console.log(job.attemptsMade);
                    console.log(await job.getState());
                    if (argv.remove === true){
                        await job.remove();
                    }
                }
            }else{
                let jobs = await app.db.queue(argv.queue).getJobs(argv.state ? argv.state.split(',') : undefined);
                for(let job of jobs){
                    console.log("Job ID: "+job.id);
                    console.log(job.data, job.stacktrace, job.failedReason, job.returnvalue);
                    console.log(job.attemptsMade);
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
        app.config.log.path = 'console';
        app.config.env = 'development';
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