const yargs = require('yargs');
const moment = require('moment');

async function execute(context){
    let args = yargs(context.args).argv;
    try {
        const Logs = context.db.getModel('sys.log');
        const date = moment().add(-1, 'days').toDate();
        const logs = await Logs._search([
            ['created_at', '>=', date],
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
        context.db.emit('sys.notify-telegram', {
            chat_id: args.chat,
            text: `Thống kê tin nhắn sms trong vòng 24h:
Thành công: ${success ? success.qty : 0}
Thất bại:  ${failed ? failed.qty : 0}`
        })
    } catch (error) {
        console.log(error);
    }
}

module.exports = {
    execute
}