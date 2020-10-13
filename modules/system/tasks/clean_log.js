const moment = require('moment');

async function execute(context){
    try{
        let maxage = 0;
        for(let arg of context.args){
            if (arg && arg.indexOf('--max-age=') == 0){
                let p = arg.split('=');
                maxage = parseInt(p[1]);
                break;
            }
        }
        if (maxage > 0){
            //get all or in batch
            const Log = context.db.getModel('sys.log');
            let time = moment().subtract(maxage, 'day');
            await Log.remove([['created_at', '<', time.toDate()]])
            context.db.log("_system", `Clean system audit log`, "sys.housekeeping.log");
        }
    }catch(e){
        context.db.log("_system", `Clean system audit log failed`, "sys.housekeeping.log");
    }
}

module.exports = {
    execute
}