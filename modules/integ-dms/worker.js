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
                                    message: res.errorsmsg ? res.errorsmsg[0] : res.message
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
                db.app.logger.error({err: error.message}, 'integ-dms worker error');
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
                    //await Map.check_unit(data.id);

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

                db.app.logger.info({count: products.length}, 'Sync dms products');
                if (products.length > 0){
                    const ServiceProvider = db.getModel('sys.service.provider');
                    const Setting = db.getModel('res.setting');
                    const client_id = await Setting.readStr('integ.dms.client')
                    let client = await ServiceProvider.get_provider(client_id);
                    //what if unit had changed?
                    let res = await client.update_products(products);
                    db.app.logger.info({res}, 'Update dms product completed');
                    if (!res.status){
                        //TODO: update error message.
                        if (products.length == 1){
                            for(let c of products){
                                await Map._write({
                                    id: c.id,
                                    message: res.errorsmsg ? res.errorsmsg[0] : res.message
                                });
                            }
                        }
                        db.log('system', res.message, 'dms.sync.error', res);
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
                db.app.logger.error({err: error.message}, 'integ-dms worker error');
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
                if (order.meta){
                    const ServiceProvider = db.getModel('sys.service.provider');
                    const Setting = db.getModel('res.setting');
                    const client_id = await Setting.readStr('integ.dms.client')
                    let client = await ServiceProvider.get_provider(client_id);
                    if (!client.should_update(order)){
                        return true;
                    }
                    //đây là đồng bộ sale in
                    if(order.meta.dms_order_code){
                        db.app.logger.info({id: order.id, status: order.status}, 'update dms order status');
                        let res = await client.update_purchase_order_status(order);
                        if (!res.status){
                            db.app.logger.error(res, 'failed to update dms order');
                            throw new Error('update order failed');
                        }
                    }
                    //đây là đồng bộ sale out
                    if(order.meta.dms_order_sale_code){
                        db.app.logger.info({
                            id: order.id, 
                            status: order.status, 
                            code: order.code, 
                            dms_code: order.meta.dms_order_sale_code
                        }, 'update dms bill status');
                        let res = await client.update_order_sale_status(order);
                        if (!res.status){
                            db.app.logger.error(res, 'failed to update dms bill');
                            throw new Error('update bill failed');
                        }
                    }
                }
            } catch (error) {
                db.app.logger.error({err: error.message, data: error.response ? error.response.data : undefined}, 'Error integ-dms worker');
                throw error;
            } finally{
            }
            return true;
        });

        const InvQueue = db.queue('dms-order-inv');
        InvQueue.process(1, async (job) => {
            try {
                const InvLine = db.getModel('wh.inventory.line');
                let data = job.data;
                const lines = await InvLine.search([['inventory', '=', data.inventory]], {
                    joins: [
                        {to: 'sale.order.line', as: 'soline', by: 'order_line_id', column: 'id'},
                        {to: 'dms.product', as: 'product', by: 'product'},
                    ],
                    fields: ['*', 'soline.meta', 'soline.price', 'soline.issue_code', 'product.dms_id']
                });
                const ServiceProvider = db.getModel('sys.service.provider');
                const Setting = db.getModel('res.setting');
                const client_id = await Setting.readStr('integ.dms.client')
                let client = await ServiceProvider.get_provider(client_id);
                
                //TODO: neu thay doi don vi tinh cua don hang?
                db.app.logger.debug(data, 'create dms import');
                let res = await client.create_inventory_import({
                    meta: data.order_meta,
                    status: data.order_status,
                    lines: lines.map(line => {
                        return {
                            product: line.soline_meta.dms_product || line.product_dms_id,
                            quantity: line.quantity,
                            unit: line.soline_meta.dms_unit,
                            price: line.soline_price,
                            issue_code: line.soline_issue_code,
                        }
                    })
                });
                if (!res.status){
                    db.app.logger.error(res, 'failed to update dms order');
                    throw new Error('update order failed');
                }
            } catch (error) {
                db.app.logger.error({err: error.message, data: error.response ? error.response.data : undefined}, 'Error integ-dms worker');
                throw error;
            } finally{
            }
            db.app.logger.info(job.data, 'DMS order updated');
            return true;
        });

        async function on_inventory_status_changed(data){
            if (data.meta.changed.includes('status')){
                try {
                    const Inv = db.getModel('wh.inventory', {user: {username: 'system', admin: true}});
                    const Order = db.getModel('sale.order', {user: {username: 'system', admin: true}});
                    const Liability = db.getModel('sale.liability', {user: {username: 'system', admin: true}});
                    let inv = await Inv.findById(data.id);
                    if (inv.meta && inv.meta.sync_to_dms){
                        return;
                    }
                    if (inv.status == Inv.statuses.SHIPPED.id){
                        let liabilities = await Liability.first([['inventory', '=', inv.id]]);
                        if (liabilities){
                            let order = await Order.findById(liabilities.sale_order);
                            if (!order.meta.dms_order_code){
                                return;
                            }
                            //set issued quantity
                            let created = await Liability.count_created(liabilities.sale_order);
                            let pending = created.find(l => l.qty_max > l.quantity);
                            if (!pending){
                                //toan bo dong da duoc tao y/c xuat kho.
                                let inventories = await Liability.search([['sale_order', '=', liabilities.sale_order]], {
                                    includes: ['inventory'],
                                    fields: ['inventory.status']
                                });
                                pending = inventories.find(iv => iv.inventory_status < Inv.statuses.SHIPPED.id);
                                if (!pending){
                                    order.status = Order.STATUS.ISSUED;
                                }else{
                                    order.status = Order.STATUS.ISSUED_PARTLY;
                                }
                            }else{
                                order.status = Order.STATUS.ISSUED_PARTLY;
                            }
                            //tao job
                            const job = db.addJob(InvQueue, {
                                order_meta: order.meta,
                                id: order.id,
                                order_status: order.status,
                                inventory: data.id,
                            }, {
                                attempts: 3,
                                jobId: `dms:create-inventory-${data.id}`,
                                removeOnComplete: {
                                    age: 260, //giu 1 phut
                                },
                                removeOnFail: true,
                            });
                            db.app.logger.info({job, meta: order.meta}, 'inv job created');
                            inv.meta.sync_to_dms = true;
                            await Inv._write({
                                id: inv.id,
                                meta: inv.meta
                            });
                        }
                    }
                } catch (error) {
                    db.app.logger.error({err: error.message}, 'integ-dms worker error');
                }
            }
        }

        async function on_order_status_changed(data){
            if (data.meta.changed.includes('status')){
                const Order = db.getModel('sale.order', {user: {username: 'system', admin: true}});
                let order = await Order.findById(data.id);
                db.app.logger.debug({code: order.code, status: order.status}, "order status changed");
                db.addJob(OrderQueue, data, {
                    attempts: 3,
                    jobId: `update-dms-order-${data.id}:${order.status}`,
                    removeOnComplete: {
                        age: 30, //giu 3 giây
                    },
                    removeOnFail: true,
                });
            }
        }

        async function on_customer_update(data){
            db.addJob(CustomerQueue, {id: data.id}, {
                attempts: 6,
                jobId: `dms-customer-sync-${data.id}`,
                removeOnComplete: true,
                removeOnFail: true,
            })
        }
        async function on_product_update(data){
            const Map = db.getModel('dms.product');
            await Map.check_unit(data.id);
            db.addJob(ProductQueue, {id: data.id}, {
                attempts: 6,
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
        db.on('wh.inventory:update', on_inventory_status_changed);
    }
}

module.exports = root;