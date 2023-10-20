const yargs = require('yargs');
async function execute(context){
    //let args = yargs(context.args).argv;
    try {
        const db = context.db;
        const DMSProduct = db.getModel('dms.product');
        const Product = db.getModel('product');
        const ServiceProvider = db.getModel('sys.service.provider');
        const Setting = db.getModel('res.setting');
        const client_id = await Setting.readStr('integ.dms.client')
        let client = await ServiceProvider.get_provider(client_id);

        let page = 1;
        while(true){
            const products = await client.get_products({
                page_size: 200,
                page
            });
            if (products.length <= 0){
                break;
            }
            for(let product of products){
                let dms = await DMSProduct.first([['dms_id', '=', product.ma_sp]])
                if (dms){
                    continue;
                }
                let lilog = await Product.first([['code', '=', product.ma_sp]]);
                if (lilog){
                    await DMSProduct.write({
                        id: lilog.id,
                        dms_id: product.ma_sp,
                        dms_base_unit_name: product.dvt_le,
                        dms_pack_unit_name: product.dvt_chan,
                        base_unit: product.default_uom,
                        pack_unit: 0,
                        last_sync: new Date(),
                        message: 'Create from DMS',
                    })
                }
            }
            page++;
        }
    } catch (error) {
        console.log(error);
    }
}

module.exports = {
    execute
}