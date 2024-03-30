const root = {
    listen: async function(db){
        const OrderQueue = db.queue('utop-order');
        OrderQueue.process(2, async (job) => {
            try {
                let data = job.data;
                if (data.meta && data.meta.utop_order_code){
                    const ServiceProvider = db.getModel('sys.service.provider');
                    const Setting = db.getModel('res.setting');
                    const client_id = await Setting.readStr('integ.utop.client')
                    let client = await ServiceProvider.get_provider(client_id);
                    if (!client){
                        return true;
                    }
                    if (!client.should_update(data)){
                        return true;
                    }
                    db.app.logger.debug({id: data.id, status: data.status}, 'update utop order status');
                    let res = await client.update_order_status(data);
                    // if (!res.Success){
                    //     db.app.logger.error(res, 'failed to update utop order');
                    //     throw new Error('update order failed');
                    // }
                }
            } catch (error) {
                db.app.logger.error({err: error.message, data: error.response ? error.response.data : undefined}, 'Error integ-utop worker');
                throw error;
            } finally{
            }
            db.app.logger.info(job.data, 'UTOP order updated');
            return true;
        });

        async function on_order_status_changed(data){
            if (data.meta.changed.includes('status')){
                const Order = db.getModel('sale.order', {user: {username: 'system', admin: true}});
                let order = await Order.findById(data.id);
                if (order.meta && order.meta.utop_order_code){
                    db.addJob(OrderQueue, {
                        id: order.id,
                        meta: order.meta,
                        status: order.status,
                    }, {
                        attempts: 3,
                        jobId: `update-dms-order-${data.id}:${order.status}`,
                        removeOnComplete: {
                            age: 60, //giu 1 phut
                        },
                        removeOnFail: true,
                    });
                }
            }
        }

        async function on_order_return_status_changed(data){
            if (data.meta.changed.includes('status')){
                const Order = db.getModel('sale.order.return', {user: {username: 'system', admin: true}});
                let order = await Order.findById(data.id);
                //đã nhập hàng
                if (order.status == 10){
                    //tìm đơn bán
                    const SaleOrder = db.getModel('sale.order', {user: {username: 'system', admin: true}});
                    const so = await SaleOrder.findById(order.order_id);
                    if (so.meta && so.meta.utop_order_code){
                        //nếu đơn hàng ở trạng thái "giao không thành công thì bỏ qua";
                        if (so.status == SaleOrder.STATUS.SHIP_FAILED){
                            return;
                        }
                        db.addJob(OrderQueue, {
                            id: so.id,
                            meta: so.meta,
                            status: 100
                        }, {
                            attempts: 3,
                            jobId: `update-dms-order-${so.id}:100`,
                            removeOnComplete: {
                                age: 60, //giu 1 phut
                            },
                            removeOnFail: true,
                        });
                    }
                }
            }
        }
        //update bang map khi san pham thay doi hoac gia thay doi
        //de utop biet ma cap nhat.
        async function on_product_update(data){
            const UtopProduct = db.getModel('utop.product');
            //update updated at
            let map = await UtopProduct.search([['product', '=', data.id]]);
            for(let r of map){
                await UtopProduct._write({
                    id: r.id,
                    timestamp: (new Date()).getTime()
                }, {}, {no_db_log: true})
            }
        }
        async function on_sale_price_update(data){
            const UtopProduct = db.getModel('utop.product');
            const Setting = db.getModel('res.setting');
            const SalePriceItem = db.getModel('sale.price.item');
            let config = await Setting.read_to_object('integ.utop');
            const sale_price_id = config['integ.utop.default_sale_price'];
            let sp = await SalePriceItem.findById(data.id);
            if (sp.sale_price == sale_price_id){
                let map = await UtopProduct.search([['product', '=', sp.product]]);
                for(let r of map){
                    await UtopProduct._write({
                        id: r.id,
                        timestamp: (new Date()).getTime()
                    }, {}, {no_db_log: true})
                }
            }
        }
        db.on('sale.order:update', on_order_status_changed);
        db.on('sale.order.return:change', on_order_return_status_changed);
        db.on('product:update', on_product_update);
        db.on('sale.price.item:update', on_sale_price_update);
    }
}

module.exports = root;