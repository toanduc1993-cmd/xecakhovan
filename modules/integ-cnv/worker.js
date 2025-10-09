const utils = require("template-core/lib/utils");

const root = {
    listen: async function(db){
        const OrderQueue = db.queue('cnv-order');
        const ProductQueue = db.queue('cnv-product');
        OrderQueue.process(2, async (job) => {
            try {
                const Order = db.getModel('sale.order', {user: {username: 'system', admin: true}});
                let data = job.data;
                let order = await Order.findById(data.id);
                if (order.meta && order.meta.cnv_order_code){
                    const ServiceProvider = db.getModel('sys.service.provider');
                    const Setting = db.getModel('res.setting');
                    const client_id = await Setting.readStr('integ.cnv.client')
                    let client = await ServiceProvider.get_provider(client_id);
                    if (!client){
                        return true;
                    }
                    //lay đơn trả hàng nếu có.
                    if (data.order_returned === true){
                        order.status = 100;
                    }
                    if (client.should_update(order)){
                        db.app.logger.debug({id: order.id, status: order.status}, 'update cnv order status');
                        await client.update_order_status(order);
                    }
                }
            } catch (error) {
                db.app.logger.error({err: error.message, data: error.response ? error.response.data : undefined}, 'Error integ-cnv worker');
                throw error;
            } finally{
            }
            return true;
        });
        ProductQueue.process(2, async (job) => {
            try {
                const NProduct = db.getModel('cnv.product');
                const Product = db.getModel('product');
                const {
                    id,
                    cnv_product_id
                } = job.data;
                let nproduct;
                let variants;
                if (cnv_product_id){
                    nproduct = await NProduct.findById(cnv_product_id, {
                        includes: ["unit"],
                        fields: ["*", "unit.name", "unit.factor"]
                    });
                    variants = [nproduct];
                }else{
                    //sẽ phải update nhiều sản phẩm
                    variants = await NProduct.search([['product', '=', id], ['is_published', '=', true]],{
                        includes: ["unit"],
                        fields: ["*", "unit.name", "unit.factor"]
                    });
                    if (variants.length > 0){
                        nproduct = variants[0];
                    }else{
                        return true;
                    }
                    
                }
                if (!nproduct.cnv_id){
                    //Trường hợp thêm mới sản phẩm đồng bộ, kiểm tra xem đã có sản phẩm chỉnh chưa.
                    //Nếu có rồi thì đây chỉ là thêm 1 biến thể mới.
                    let main_product = await NProduct.first([['product', '=', nproduct.product], ["cnv_id", "<>", "NULL"]]);
                    if (main_product){
                        nproduct.cnv_id = main_product.cnv_id;
                    }
                }
                const product = await Product.findById(nproduct.product);    
                const ServiceProvider = db.getModel('sys.service.provider');
                const Setting = db.getModel('res.setting');
                const client_id = await Setting.readStr('integ.cnv.client')
                let client = await ServiceProvider.get_provider(client_id);
                if (!client){
                    return true;
                }
                nproduct.name = (product.ecommerce_name && product.ecommerce_name != 'nil') ? product.ecommerce_name : product.name;
                
                nproduct.variants = variants.map(p => {
                    return {
                        "id": p.cnv_variant_id || "",
                        "product_id": parseInt(nproduct.cnv_id) || "",
                        "title": p.name || product.name,
                        "option1": p.unit_name,
                        "sku": p.sku,
                        "barcode": "",
                        "price": p.price,
                        "compare_at_price": 0.0,
                        "cost_per_item": 0.0,
                        "inventory_quantity": 0.0,
                        "requires_shipping": false,
                        "weight": product.weight ? (product.weight * p.unit_factor) : 0,
                    }
                });
                let res = await client.update_product(nproduct);
                for(let v of variants){
                    if (!v.cnv_variant_id){
                        v.cnv_id = res.product.id;
                        let va = res.product.variants.find(vv => vv.sku == v.sku);
                        v.cnv_variant_id = va.id;
                        await NProduct.write({
                            id: v.id,
                            cnv_id: v.cnv_id,
                            cnv_variant_id: v.cnv_variant_id
                        });
                    }
                }
                return true;
            } catch (error) {
                db.app.logger.error({detail: error.message}, 'CNV - Update product failed');
                throw error;
            }
        });

        db.on('sale.order:update', data => {
            db.addJob(OrderQueue, data, {
                attempts: 2,
                jobId: `update-cnv-order-${data.id}`,
                removeOnComplete: true,
                removeOnFail: true,
            });
        });

        db.on('sale.order.return:update', async (data) => {
            const ReturnOrder = db.getModel('sale.order.return');
            const ro = await ReturnOrder.findById(data.id);
            db.addJob(OrderQueue, {id: ro.order_id, order_returned: ro.status == ReturnOrder.status.RECEIVED}, {
                attempts: 2,
                jobId: `update-cnv-order-${ro.order_id}`,
                removeOnComplete: true,
                removeOnFail: true,
            });
        })

        db.on('product:update', data => {
            db.addJob(ProductQueue, data, {
                attempts: 2,
                jobId: `update-cnv-product-${data.id}`,
                removeOnComplete: true,
                removeOnFail: true,
            });
        });
        db.on('cnv.product:change', data => {
            data.cnv_product_id = data.id;
            db.addJob(ProductQueue, data, {
                attempts: 2,
                jobId: `update-cnv-product-p${data.id}`,
                removeOnComplete: true,
                removeOnFail: true,
            });
        });

        //TODO:
    }
}

module.exports = root;