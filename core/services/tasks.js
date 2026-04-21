const moment = require('moment');

const logger = require('./logger');
class Tasks{
    constructor(db){
        this.checkpoint = 0;
        this.db = db;
        this.everyday_tasks = [];
        let self = this;

        async function _cleanup_logs(){
            let Setting = db.getModel('res.setting');
            let max = await Setting.readInt('sys.logs.max_age').catch(e => {});
            logger.clean(max || 30);
        }
        this.everyday_tasks.push(_cleanup_logs);
        //chi co mot process chay timer.
        if (process.env.NODE_APP_INSTANCE === undefined || process.env.NODE_APP_INSTANCE == '0'){
            setInterval(() => {
                let new_checkpoint = moment();
                if (new_checkpoint.diff(self.checkpoint, 'days') > 0){
                    self.checkpoint = new_checkpoint;
                    for(let task of self.everyday_tasks){
                        try{
                            task();
                        }catch(e){
                            logger.error({err: e.message}, 'everyday task failed');
                        }
                    }
                }
            }, 10 * 60 * 1000);
        }
    }
    run_everyday(task){
        if (typeof task !== 'function') return;
        this.everyday_tasks.push(task);
    }
}

module.exports = Tasks;