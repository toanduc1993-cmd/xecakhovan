const root = {
    listen: async function(db){
        async function on_order_status_changed(data){
            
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
                })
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
                    })
                }
            }
        }
        db.on('sale.order:update', on_order_status_changed);
        db.on('product:update', on_product_update);
        db.on('sale.price.item:update', on_sale_price_update);
    }
}

module.exports = root;