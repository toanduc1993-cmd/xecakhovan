const MROClient = require('../../services/mro_sudo');
const root = {
    listen: async function(db){
        async function on_order_status_changed(data){
            if (data.meta.changed.includes('status') ||
                data.meta.changed.includes('payment_status')
            ){
                db.app.logger.debug('order status changed', data.id, data.meta.changed)
                let lock = await db.lock('order-status-changed-' + data.id, 10*1000);
                try {
                    const Order = db.getModel('sale.order', {user: {username: 'system', admin: true}});
                    const Map = db.getModel('mro.sale.order');
                    let order = await Order.findById(data.id);
                    if (order.meta && order.meta.mro_order_id){
                        let client = await MROClient.create_instance(db);
                        let to_update = {
                            id: order.meta.mro_order_id,
                            status: Map.to_mro_status(order.status),
                            payment_status: Map.to_mro_payment_status(order.payment_status),
                        }
                        db.app.logger.debug(to_update, 'update mro order status')
                        let result = await client.update_order(to_update);
                        if (!result.success){
                            db.app.logger.error(result, 'failed to update mro order');
                        }
                    }
                } catch (error) {
                    db.app.logger.error({err: error.message}, 'Error integ-mro worker');
                } finally{
                    lock.unlock();
                }
            }
        }

        let sync_product_timer = null;
        async function on_product_update(data){
            try{
                if (!sync_product_timer){
                    sync_product_timer = setTimeout(() => {
                        const Map = db.getModel('mro.product');
                        Map.push().catch(e => {
                            db.app.logger.error({err: e.message}, 'Error integ-mro worker');
                        });
                        clearTimeout(sync_product_timer);
                    }, 5000)
                }
            }catch(e){
                db.app.logger.error({err: e.message}, 'Error integ-mro worker');
            }
        }
        db.on('sale.order:update', on_order_status_changed);
        db.on('product:update', on_product_update);
    }
}

module.exports = root;