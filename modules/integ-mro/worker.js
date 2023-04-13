const MROClient = require('../../services/mro_sudo');
const root = {
    listen: async function(db){
        const ProductQueue = db.queue('mro-product');
        ProductQueue.process(2, async (job) => {
            const Map = db.getModel('mro.product');
            let product = await Map.first([['id', '=', job.data.id && job.data.id !== job.data.sale_price ? job.data.id : job.data.product_id]]);
            if (product) {
                return Map.pushOne(job.data.id && job.data.id !== job.data.sale_price ? job.data.id : job.data.product_id);
            }
        })
        const OrderQueue = db.queue('mro-order');
        OrderQueue.process(2, async (job) => {
            try {
                const Order = db.getModel('sale.order', {user: {username: 'system', admin: true}});
                const Map = db.getModel('mro.sale.order');
                let data = job.data;
                let order = await Order.findById(data.id);
                if (order.meta && order.meta.mro_order_id){
                    let status = Map.to_mro_status(order.status);
                    if (!status) return true;

                    let client = await MROClient.create_instance(db);
                    let to_update = {
                        id: order.meta.mro_order_id,
                        status,
                        payment_status: Map.to_mro_payment_status(order.payment_status),
                    }
                    db.app.logger.debug(to_update, 'update mro order status')
                    let result = await client.update_order(to_update);
                    if (!result.success){
                        db.app.logger.error(result, 'failed to update mro order');
                        throw new Error('update order failed');
                    }
                }
            } catch (error) {
                db.app.logger.error({err: error.message, data: error.response.data}, 'Error integ-mro worker');
                throw error;
            } finally{
            }
            db.app.logger.info(data, 'MRO order updated');
            return true;
        })

        async function on_order_status_changed(data){
            if (data.meta.changed.includes('status') ||
                data.meta.changed.includes('payment_status')
            ){
                db.addJob(OrderQueue, data, {
                    attempts: 5,
                    jobId: `update-mro-order-${data.id}`,
                    removeOnComplete: true,
                    removeOnFail: true,
                });
            }
        }

        async function on_product_update(data){
            db.addJob(ProductQueue, data, {
                attempts: 5,
                jobId: `update-mro-product-${data.id}`,
                removeOnComplete: true,
                removeOnFail: true,
            });
        }
      
        async function on_product_attribute_update(data){
            if (data.product_id && data.attribute_id) {
              console.log("df", data.product_id);
              db.addJob(ProductQueue, data, {
                attempts: 5,
                jobId: `update-mro-product-${data.product_id}`,
                removeOnComplete: true,
                removeOnFail: true,
              });
            }
        }

        async function on_sale_price_update(data){
            if (data.product_id) {
              db.addJob(ProductQueue, data, {
                attempts: 5,
                jobId: `update-mro-product-${data.product_id}`,
                removeOnComplete: true,
                removeOnFail: true,
              });
            }
        }
        db.on('sale.order:update', on_order_status_changed);
        db.on('product:update', on_product_update);
        db.on('product.attribute.values:update', on_product_attribute_update);
        db.on('sale.price.item:update', on_sale_price_update);

    }
}

module.exports = root;