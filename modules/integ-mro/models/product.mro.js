const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');
const MROClient = require('../../../services/mro_sudo');

class Product extends Model {
    constructor(db){
        super("product_mro", {
            id: {pk: true,  datatype: DATATYPES.INTEGER, label: "ID"},
            code: {datatype: "VARCHAR(50)", required: true, label: "Mã hệ thống"},
            lilog_id: {datatype: DATATYPES.INTEGER, unique: true, required: true, label: "ID lilog"},
        }, db)
    }
    permissions(){
        return {
            read: false,
            write: false,
            pull: auth.MANAGE.id,
            push_price: auth.MANAGE.id,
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
                    let lilog_product = await Product.write(_product);
                    await this.write({
                        id: product.id,
                        code: product.sku,
                        lilog_id: lilog_product.id
                    });
                } catch (error) {
                    this.db.log('system', 'Sync product MRO ' + error.message, 'product.api.mro.error', {product});
                }
            }
            page++;
        }
        this.log.info('product synced');
    }

    async get_product(mro_id){
        const Setting = this.db.getModel('res.setting');
        const Product = this.db.getModel('product');
        let map = await this.first([['id', '=', mro_id]]);
        if (map){
            return Product.findById(map.lilog_id);
        }
        let config = await Setting.read_to_object('product.api');
        let client = new MROClient({
            url: config['product.api.mro.url'],
            access_token: config['product.api.mro.access_token'],
        });
        //TODO:
        let product = await client.product(mro_id);
        let _product = {
            name: product.name,
            code: product.sku,
            image: product.image,
            category_id: config['product.api.mro.default_category'] || 1,
            manufacturer_id: 1,
            manufacturer_code: product.model_producer,
            purchasable: true,
            salable: product.status == 1,
            inv_issuable: true,
            inv_receivable: true,
            list_price: product.price,
            cogs: 0, //cost of goods sold
            default_uom: 1,
            vat: 10,
            items_per_box: 1,
        };
        let lilog_product = await Product.write(_product);
        await this.write({
            id: product.id,
            code: product.sku,
            lilog_id: lilog_product.id
        });
        this.log.info('new product from mro');
        return Product.findById(lilog_product.id);
    }
    async pull(){
        this.sync_product().catch(err => {
            this.log.error({stack: err.stack}, err.message)
        });
        return true;
    }

    async push_price(price_id){
        this._do_push_price(price_id).catch(err => {
            this.log.error({stack: err.stack}, err.message)
        });
        return true;
    }

    async _do_push_price(price_id){
        const SalePriceItem = this.db.getModel('sale.price.item');
        const Setting = this.db.getModel('res.setting');
        let config = await Setting.read_to_object('product.api');
        let client = new MROClient({
            url: config['product.api.mro.url'],
            access_token: config['product.api.mro.access_token'],
        });

        let prices = await SalePriceItem.search([['sale_price', '=', price_id]]);
        for(let price of prices){
            let map = await this.first([['lilog_id', '=', price.product]]);
            if (map){
                this.log.debug(price, 'update product price');
                await client.update_product({
                    id: map.id,
                    price: price.price
                });
            }
        }
    }
}

module.exports = Product;