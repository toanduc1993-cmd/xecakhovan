const root = {
    listen: async function(db){
        const OrderQueue = db.queue('dms-order');
        OrderQueue.process(2, async (job) => {
            try {
                const Order = db.getModel('sale.order', {user: {username: 'system', admin: true}});
                let data = job.data;
                let order = await Order.findById(data.id);
                if (order.meta && order.meta.dms_order_code){
                    const ServiceProvider = db.getModel('sys.service.provider');
                    const Setting = db.getModel('res.setting');
                    const client_id = await Setting.readStr('integ.dms.client')
                    let client = await ServiceProvider.get_provider(client_id);
                    if (!client.should_update(order)){
                        return true;
                    }
                    db.app.logger.debug({id: order.id, status: order.status}, 'update dms order status');
                    let res = await client.update_purchase_order_status(order);
                    if (!res.status){
                        db.app.logger.error(res, 'failed to update dms order');
                        throw new Error('update order failed');
                    }
                }
            } catch (error) {
                db.app.logger.error({err: error.message, data: error.response ? error.response.data : undefined}, 'Error integ-dms worker');
                throw error;
            } finally{
            }
            db.app.logger.info(data, 'DMS order updated');
            return true;
        })

        async function on_order_status_changed(data){
            if (data.meta.changed.includes('status')){
                db.addJob(OrderQueue, data, {
                    attempts: 5,
                    jobId: `update-dms-order-${data.id}`,
                    removeOnComplete: true,
                    removeOnFail: true,
                });
            }
        }

        db.on('sale.order:update', on_order_status_changed);
    }
}

module.exports = root;