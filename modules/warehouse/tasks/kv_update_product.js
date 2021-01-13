
async function execute(context){
    try{
        const db = context.db;
        const Client = require('../lib/kiotviet_client');
        const client = new Client(db);
        await client.init();
        let third_party = client.retailer;
        const ProductMap = db.getModel('wh.3rd_product');
        const Product = db.getModel('product');
        const Unit = db.getModel('res.unit');

        let args = {
            size: 100
        };
        for(let i=0; i<context.args; i++){
            if (context.args[i] == '--size' && context.args[i+1]){
                args.size = parseInt(context.args[i+1]);
            }
        }
        let products = await client.products({pageSize: args.size, orderBy: 'id', orderDirection: 'DESC'});
        if (products.data.length > 0){
            for(let product of products.data){
                try {
                    let exist = await ProductMap.get_product_id(third_party, product.code);
                    if (exist){ continue; }
                    let our = await Product.search([['code', '=', product.code]]);
                    if (our && our[0]){
                        await ProductMap.write({third_party, other_product_id: product.code, product: our[0].id});
                    }else{
                        let unit = await Unit.search([['display_name', '=', product.unit]]);
                        let units = unit.map(u => u.id);
                        our = await Product.write({
                            code: product.code, name: product.name, purchasable: true, salable: true,
                            list_price: product.basePrice, 
                            default_uom: units[0],
                            description: product.description,
                            units
                        });
                        await ProductMap.write({third_party, other_product_id: product.code, product: our.id});
                        db.log('system', 'Create product follow Kiotviet', 'warehouse.kiotviet.api', {}, our.id);
                    }
                    synced++;
                } catch (error) {
                    console.log(error);
                    db.log('system', 'ERROR: syncing product from kiotviet', 'warehouse.kiotviet.api', error);
                }
            }
        }
    }catch(e){
        console.log(e);
        //log error
    }
}

module.exports = {
    execute
}