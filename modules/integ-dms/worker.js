const root = {
    listen: async function(db){
        const CustomerQueue = db.queue('dms-customer');
        CustomerQueue.process(1, async (job) => {
            try {
                const data = job.data;
                let customers = [];
                if (data.id){
                    //sync single customer
                    let sql = `SELECT customer.*, adr.ward, adr.province, adr.line1, adr.line2, adr.district  FROM wh_customer customer
                    JOIN dms_lilog_customer dms ON customer.id = dms.id
                    LEFT JOIN res_address adr ON customer.address = adr.id
                    WHERE customer.id = $1`;

                    customers = (await db.pool.query({
                        text: sql,
                        values: [data.id]
                    })).rows;
                }else{
                    //sync all customer
                    let sql = `SELECT customer.*, adr.ward, adr.province, adr.line1, adr.line2, adr.district FROM wh_customer customer
                    JOIN dms_lilog_customer dms ON customer.id = dms.id
                    LEFT JOIN res_address adr ON customer.address = adr.id
                    WHERE dms.last_sync IS NULL OR dms.last_sync < customer.updated_at OR dms.message <> 'OK'`;

                    customers = (await db.pool.query({
                        text: sql,
                        values: []
                    })).rows;
                }
                if (customers.length > 0){
                    const ServiceProvider = db.getModel('sys.service.provider');
                    const Setting = db.getModel('res.setting');
                    const client_id = await Setting.readStr('integ.dms.client')
                    let client = await ServiceProvider.get_provider(client_id);
                    let res = await client.update_agents(customers);
                    const Map = db.getModel('dms.customer');
                    if (!res.status){
                        //TODO: update error message.
                        if (customers.length == 1){
                            for(let c of customers){
                                await Map._write({
                                    id: c.id,
                                    message: res.errormsg[0]
                                });
                            }
                        }
                        db.log('system', res.message, 'dms.sync.error', res);
                        throw new Error(res.message);
                    }
                    for(let c of customers){
                        await Map._write({
                            id: c.id,
                            last_sync: new Date(),
                            message: 'OK'
                        });
                    }
                }
            } catch (error) {
                console.log(error);
                throw error;
            }
            return true;
        })

        const ProductQueue = db.queue('dms-product');
        ProductQueue.process(1, async (job) => {
            const Map = db.getModel('dms.product');
            try {
                const data = job.data;
                let products = [];
                if (data.id){
                    //sync single product
                    //đảm bảo unit không bị thay đổi.
                    await Map.check_unit(data.id);

                    let sql = `SELECT product.*, 
                    dms.dms_base_unit_name,
                    dms.dms_pack_unit_name,
                    dms.dms_hsqd ,
                    m.name as manufacturer_name
                    FROM product
                    JOIN dms_product dms ON product.id = dms.id
                    LEFT JOIN product_manufacturer m ON product.manufacturer_id = m.id
                    WHERE product.id = $1`;
                    products = (await db.pool.query({
                        text: sql,
                        values: [data.id]
                    })).rows;
                }else{
                    //sync all customer
                    let sql = `SELECT product.*, 
                    dms.dms_base_unit_name,
                    dms.dms_pack_unit_name,
                    dms.dms_hsqd ,
                    m.name as manufacturer_name
                    FROM product
                    JOIN dms_product dms ON product.id = dms.id
                    LEFT JOIN product_manufacturer m ON product.manufacturer_id = m.id
                    WHERE dms.last_sync < product.updated_at OR dms.message <> 'OK'`;

                    products = (await db.pool.query({
                        text: sql,
                        values: []
                    })).rows;
                }

                if (products.length > 0){
                    const ServiceProvider = db.getModel('sys.service.provider');
                    const Setting = db.getModel('res.setting');
                    const client_id = await Setting.readStr('integ.dms.client')
                    let client = await ServiceProvider.get_provider(client_id);
                    //what if unit had changed?
                    let res = await client.update_products(products);
                    
                    if (!res.status){
                        //TODO: update error message.
                        if (products.length == 1){
                            for(let c of products){
                                await Map._write({
                                    id: c.id,
                                    message: res.errormsg[0]
                                });
                            }
                        }
                        db.log.error('system', res.message, 'dms.sync.error', res);
                        throw new Error(res.message);
                    }
                    
                    for(let c of products){
                        await Map._write({
                            id: c.id,
                            last_sync: new Date(),
                            message: 'OK'
                        });
                    }
                }
            } catch (error) {
                console.log(error);
                throw error;
            }
            return true;
        })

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
                const Order = db.getModel('sale.order', {user: {username: 'system', admin: true}});
                let order = await Order.findById(data.id);
                db.addJob(OrderQueue, data, {
                    attempts: 5,
                    jobId: `update-dms-order-${data.id}:${order.status}`,
                    removeOnComplete: {
                        age: 60, //giu 1 phut
                    },
                    removeOnFail: true,
                });
            }
        }

        async function on_customer_update(data){
            db.addJob(CustomerQueue, {id: data.id}, {
                attempts: 5,
                jobId: `dms-customer-sync-${data.id}`,
                removeOnComplete: true,
                removeOnFail: true,
            })
        }
        async function on_product_update(data){
            db.addJob(ProductQueue, {id: data.id}, {
                attempts: 5,
                jobId: `dms-product-sync-${data.id}`,
                removeOnComplete: true,
                removeOnFail: true,
            })
        }

        //causing loop
        db.subscribe('dms.update');
        db.on('dms.update', function(data){
            switch (data.type){
                case 'product': on_product_update({id: data.id}); break;
                case 'customer': on_customer_update({id: data.id}); break;
            }
        });
        db.on('product.units:change', function(data){
            //trigger update
            on_product_update({id: data.product});
        })

        db.on('product:update', on_product_update);
        db.on('sale.order:update', on_order_status_changed);
        db.on('wh.customer:update', on_customer_update);
    }
}

module.exports = root;