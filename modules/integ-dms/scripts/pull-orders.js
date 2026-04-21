const yargs = require('yargs');
function execute(context){
    let args = yargs(context.args).argv;
    try {
        const Order = context.db.getModel('dms.sale.order');
        Order._do_sync_orders(args).catch(err => {
            context.db.log('system', 'Pull DMS order failed', 'integ-dms.pull-order.error', {messsage: err.messsage, stack: err.stack});
        })
    } catch (error) {
        console.error('pull-orders failed', error.message);
    }
}

module.exports = {
    execute
}