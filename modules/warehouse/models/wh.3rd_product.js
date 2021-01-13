const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');
class WhLocation extends Model {
    constructor(db){
        super("wh_3rd_product", {
            id: {pk: true, datatype: "serial", label: 'ID'},
            third_party: {datatype: DATATYPES.SHORT_STRING, required: true, label: 'Third party'},
            other_product_id: {datatype: DATATYPES.SHORT_STRING, required: true, label: 'ID SP trên hệ thống khác'},
            product: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: 'product'}, label: 'Product'},
        }, db);
        this.name = 'wh.3rd_product';
    }
    async write(args, options){
        return super.write(args, options);
    }

    permissions(){
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE.id,
            sync_kiotviet_products: auth.MANAGE.id,
        }
    }

    async get_product_id(third_party, id){
        let products = await this.search([['third_party', '=', third_party], ['other_product_id', '=', id]]);
        return products[0];
    }
    async sync_kiotviet_products(){
        this._sync_kiotviet_products();
        return true;
    }
    async _sync_kiotviet_products(){
        const Product = this.db.getModel('product');
        const Unit = this.db.getModel('res.unit');
        const Client = require('../lib/kiotviet_client');
        const client = new Client(this.db);
        await client.init();
        let third_party = client.retailer;
        let currentItem = 0;
        let total, synced;
        while(true){
            let products = await client.products({pageSize: 100, orderBy: 'id', orderDirection: 'DESC', currentItem});
            total = products.total;
            if (products.data.length > 0){
                for(let product of products.data){
                    try {
                        let exist = await this.get_product_id(third_party, product.code);
                        if (exist){ continue; }
                        let our = await Product.search([['code', '=', product.code]]);
                        if (our && our[0]){
                            await this.write({third_party, other_product_id: product.code, product: our[0].id});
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
                            await this.write({third_party, other_product_id: product.code, product: our.id});
                            this.db.log('system', 'Create product follow Kiotviet', 'warehouse.kiotviet.api', {}, our.id);
                        }
                        synced++;
                    } catch (error) {
                        this.db.log('system', 'ERROR: syncing product from kiotviet', 'warehouse.kiotviet.api', error);
                    }
                }
                if (products.data.length < 100){
                    break;
                }
                currentItem += products.data.length;
            }
            break;
        }
        return {
            total,
            synced
        }
    }
}

module.exports = WhLocation;