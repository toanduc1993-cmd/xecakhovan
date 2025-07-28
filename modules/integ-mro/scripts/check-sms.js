const yargs = require('yargs');
const moment = require('moment');

async function execute(context){
    let args = yargs(context.args).argv;
    try {
        const Logs = context.db.getModel('sys.log');
        const date = moment().add(-1, 'days');
        const from = moment();
        const logs = await Logs._search([
            ['created_at', '>=', date.toDate()],
            '|',
            ['category', '=', 'tp.send-sms.error'],
            ['category', '=', 'tp.send-sms'],
        ], {
            groupby: 'category',
            orderBy: false
        }, {
            select: 'category, count(id) as qty'
        });
        
        const success = logs.find(l => l.category == 'tp.send-sms');
        const failed = logs.find(l => l.category == 'tp.send-sms.error');
        let text = `Thống kê tin nhắn sms trong từ ${date.format("DD/MM/YYYY HH:mm")} đến ${from.format("DD/MM/YYYY HH:mm")}
Thành công: ${success ? success.qty : 0}
Thất bại:  ${failed ? failed.qty : 0}`;
        
        const ServiceProvider = context.db.getModel('sys.service.provider');
        const provider = await ServiceProvider.get_provider(args.notifier || 'mattermost');
        if (provider){
            if (failed && failed.qty > 0){
                let last_failed = await Logs.first([['category', '=', 'tp.send-sms.error']], {limit: 1});
                if (last_failed){
                    text += `\nLast Failed: ${last_failed.action}`;
                }
            }   
            await provider.send_text(args.chat, text); 
        }else{
            context.db.emit('sys.notify-telegram', {
                chat_id: args.chat,
                text
            })
        }
    } catch (error) {
        console.log(error);
    }
}

module.exports = {
    execute
}