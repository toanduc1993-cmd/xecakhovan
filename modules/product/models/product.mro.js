const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');
const MROClient = require('../../../services/mro_sudo');

class Product extends Model {
    constructor(db){
        super("product", {
        }, db)
    }
    async init(){
    }
    async sync(){
    }
    permissions(){
        return {
            read: false,
            write: false,
            pull: auth.MANAGE.id,
        }
    }
    async sync_product(){
        const Setting = this.db.getModel('res.setting');
        const Product = this.db.getModel('product');
        let config = await Setting.read_to_object('product.api');
        let client = new MROClient({
            url: config['product.api.mro.url'],
            access_token: config['product.api.mro.access_token'],
        });
        let page = 1;
        while(true){
            this.log.info({page}, 'reading from mro');
            let products = await client.products({limit: 500, page});
            if (products.length < 1){
                break;
            }
            this.log.info({product_count: products.length}, 'update product');
            for(let product of products){
                //do map and update
                try {
                    let _product = {
                        name: product.name,
                        code: product.sku,
                        image: product.image,
                        category_id: config['product.api.mro.default_category'] || 1,
                        //manufacturer_id: 1,
                        manufacturer_code: product.model_producer,
                        //purchasable: true,
                        salable: product.status == 1,
                        //inv_issuable: true,
                        //inv_receivable: true,
                        list_price: product.price,
                        //cogs: 0, //cost of goods sold
                        //default_uom: 1,
                        //vat: 10,
                        //items_per_box: 1,
                    };
                    let p = await Product.first([['code', '=', product.sku]]);
                    if (p){
                        _product.id = p.id;
                    }else{
                        _product = Object.assign(_product, {
                            manufacturer_id: config['product.api.mro.default_manufacturer'] || 1,
                            purchasable: true,
                            inv_issuable: true,
                            inv_receivable: true,
                            cogs: 0, //cost of goods sold
                            default_uom: 1,
                            vat: 10,
                            items_per_box: 1,
                        })
                    }
                    await Product.write(_product);
                } catch (error) {
                    this.db.log('system', 'Sync product MRO ' + error.message, 'product.api.mro.error', {product});
                }
            }
            page++;
        }
        this.log.info('product synced');
    }
    async pull(){
        this.sync_product().catch(err => {
            this.log.error({stack: err.stack}, err.message)
        });
        return true;
    }
}

module.exports = Product;