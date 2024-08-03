const root = {
    listen: async function(db){
        const OrderQueue = db.queue('nhanh-order');
        const ProductQueue = db.queue('nhanhvn-product');
        OrderQueue.process(2, async (job) => {
            try {
                const Order = db.getModel('sale.order', {user: {username: 'system', admin: true}});
                let data = job.data;
                let order = await Order.findById(data.id);
                if (order.meta && order.meta.nhanhvn_order_code){
                    const ServiceProvider = db.getModel('sys.service.provider');
                    const Setting = db.getModel('res.setting');
                    const client_id = await Setting.readStr('integ.nhanhvn.client')
                    let client = await ServiceProvider.get_provider(client_id);
                    if (!client){
                        return true;
                    }
                    if (!client.should_update(order)){
                        return true;
                    }
                    db.app.logger.debug({id: order.id, status: order.status}, 'update nhanhvn order status');
                    let res = await client.update_order_status(order);
                }
            } catch (error) {
                db.app.logger.error({err: error.message, data: error.response ? error.response.data : undefined}, 'Error integ-nhanhvn worker');
                throw error;
            } finally{
            }
            db.app.logger.info(job.data, 'NhanhVN order updated');
            return true;
        });
        ProductQueue.process(2, async (job) => {
            try {
                const NProduct = db.getModel('nhanhvn.product');
                const Product = db.getModel('product');
                const {
                    id,
                    nhanh_product_id
                } = job.data;
                let nproduct;
                if (nhanh_product_id){
                    nproduct = await NProduct.findById(nhanh_product_id);
                }else{
                    nproduct = await NProduct.findOne([['product', '=', id]]);
                }
                const product = await Product.findById(nproduct.product);    
                const ServiceProvider = db.getModel('sys.service.provider');
                const Setting = db.getModel('res.setting');
                const client_id = await Setting.readStr('integ.nhanhvn.client')
                let client = await ServiceProvider.get_provider(client_id);
                if (!client){
                    return true;
                }
                nproduct.vat = product.vat;
                if (product.weight){
                    nproduct.ship_weight = product.weight * 1000;
                }
                nproduct.name = nproduct.name || product.name;
                //không thể tìm theo mã sản phẩm được.
                let res = await client.update_product(nproduct);
                if (!nproduct.nhanh_id){
                    nproduct.nhanh_id = res.ids[nproduct.sku];
                    await NProduct.write(nproduct);
                }
                return true;
            } catch (error) {
                db.app.logger.error({detail: error.message}, 'Nhanhvn - Update product failed');
                throw error;
            }
        });

        db.on('sale.order:update', data => {
            db.addJob(OrderQueue, data, {
                attempts: 2,
                jobId: `update-nhanh-order-${data.id}`,
                removeOnComplete: true,
                removeOnFail: true,
            });
        });

        db.on('product:update', data => {
            db.addJob(ProductQueue, data, {
                attempts: 2,
                jobId: `update-nhanh-product-${data.id}`,
                removeOnComplete: true,
                removeOnFail: true,
            });
        });
        db.on('nhanhvn.product:change', data => {
            data.nhanh_product_id = data.id;
            db.addJob(ProductQueue, data, {
                attempts: 2,
                jobId: `update-nhanh-product-p${data.id}`,
                removeOnComplete: true,
                removeOnFail: true,
            });
        });
        
        //TODO:
    }
}

module.exports = root;