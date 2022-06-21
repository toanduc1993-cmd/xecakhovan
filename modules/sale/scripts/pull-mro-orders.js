const yargs = require('yargs');
function execute(context){
    //let args = yargs(context.args).argv;
    try {
        const Order = context.db.getModel('sale.order.mro');
        Order._do_sync_orders().catch(err => {
            context.db.log('system', 'Pull MRO order failed', 'system.api.mro.order.error', {messsage: err.messsage, stack: err.stack});
        })
    } catch (error) {
        
    }
}

module.exports = {
    execute
}