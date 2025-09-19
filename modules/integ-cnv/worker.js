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
                if (order.meta){
                    const ServiceProvider = db.getModel('sys.service.provider');
                    const Setting = db.getModel('res.setting');
                    const client_id = await Setting.readStr('integ.cnv.client')
                    let client = await ServiceProvider.get_provider(client_id);
                    if (!client){
                        return true;
                    }
                    if (order.meta.cnv_order_code && client.should_update(order)){
                        db.app.logger.debug({id: order.id, status: order.status}, 'update cnv order status');
                        await client.update_order_status(order);
                    }
                    if (order.status == Order.STATUS.COMPLETED && order.meta.cnv_push){
                        //Nếu đơn hoàn thành, đẩy lên cnv
                        db.app.logger.debug({id: order.id, status: order.status}, 'push order to cnv');
                        const Address = db.getModel('res.address');
                        const Line = db.getModel('sale.order.line');
                        const NProduct = db.getModel('cnv.product');
                        const Unit = db.getModel('res.unit');
                        const UnitConvert = Unit.create_converter();
                        const NOrder = db.getModel('cnv.sale.order');

                        if (order.shipping_address){
                            order.address = await Address.findById(order.shipping_address);
                        }else{
                            order.address = {};
                        }
                        order.lines = [];
                        let lines = await Line.search([['order_id', '=', order.id]]);
                        for(let line of lines){
                            let np = await NProduct.first([['product', '=', line.product], ['unit', '=', line.unit]]);
                            //TODO: trường hợp có giảm giá thì tính sao?
                            if (np){
                                //khớp được theo đơn vị tính
                                order.lines.push({
                                    product: np.sku,
                                    nId: np.cnv_id,
                                    nQuantity: line.quantity,
                                    product_name: np.name,
                                    product_code: np.sku,
                                    price: utils.round(line.price - line.discount, 0),
                                })
                            }else{
                                //trường hợp không thể khớp được theo đơn vị tính.
                                np = await NProduct.first([['product', '=', line.product]]);
                                if (np){
                                    //can convert sang don vi tinh phu hop.
                                    let qty = await UnitConvert.from_base_quantity(line.qty_base, np.unit);
                                    order.lines.push({
                                        product: np.sku,
                                        nId: np.cnv_id,
                                        nQuantity: qty,
                                        product_name: np.name,
                                        product_code: np.sku,
                                        price: utils.round((line.quantity * (line.price - line.discount)) / qty, 0),
                                    });  
                                }else{
                                    let r = await NProduct.write({
                                        product:  line.product,
                                        unit: line.unit,
                                        is_published: true,
                                        inventory_weight: 1,
                                    }, {_auto: true});
                                    np = await NProduct.findById(r.id);
                                    order.lines.push({
                                        product: np.sku,
                                        nQuantity: line.quantity,
                                        product_name: np.name,
                                        product_code: np.sku,
                                        price: utils.round(line.price - line.discount, 0),
                                    });
                                }
                            }
                        }
                        order.source = order.meta.cnv_push;
                        let res = await client.create_order(order);
                        if (res.code == 1){
                            await NOrder.write({
                                id: res.data.orderId,
                                lilog_id: order.id,
                                message: 'OK',
                                raw: {}
                            });
                            order.meta.cnv_order_code = res.data.orderId;
                            //fake status cua don hang nay de ham update status se chuyen trang thai
                            //don tren cnv sang Success.
                            order.status = 61;
                            await client.update_order_status(order);
                        }
                    }
                }
            } catch (error) {
                db.app.logger.error({err: error.message, data: error.response ? error.response.data : undefined}, 'Error integ-cnv worker');
                throw error;
            } finally{
            }
            db.app.logger.info(job.data, 'CNV order updated');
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
                if (cnv_product_id){
                    nproduct = await NProduct.findById(cnv_product_id);
                }else{
                    nproduct = await NProduct.findOne([['product', '=', id]]);
                }
                const product = await Product.findById(nproduct.product);    
                const ServiceProvider = db.getModel('sys.service.provider');
                const Setting = db.getModel('res.setting');
                const client_id = await Setting.readStr('integ.cnv.client')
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
                if (!nproduct.cnv_id){
                    console.log(res);
                    // nproduct.cnv_id = res.ids[nproduct.sku];
                    // nproduct.cnv_variant_id = 0;
                    // await NProduct.write(nproduct);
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