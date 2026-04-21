const yargs = require('yargs');
function execute(context){
    //let args = yargs(context.args).argv;
    try {
        const Order = context.db.getModel('mro.sale.order');
        Order._do_sync_orders().catch(err => {
            context.db.log('system', 'Pull MRO order failed', 'integ-mro.pull-order.error', {messsage: err.messsage, stack: err.stack});
        })
    } catch (error) {
        console.error('pull-mro-orders failed', error.message);
    }
}

module.exports = {
    execute
}