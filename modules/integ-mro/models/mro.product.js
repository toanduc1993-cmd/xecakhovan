const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');
const MROClient = require('../../../services/mro_sudo');
const required = true;

class MROProduct extends Model {
    constructor(db){
        super("mro_product", {
            id: {pk: true,  datatype: DATATYPES.INTEGER, label: "ID Lilog"},
            mro_id: {datatype: DATATYPES.INTEGER, required: true, label: "ID MRO"},
            last_sync: {datatype: DATATYPES.TIMESTAMPTZ, required, label: "Đồng bộ lúc"},
            message: {datatype: DATATYPES.STRING_LONG, label: "Message"},
        }, db)
    }
    async init(){
        await super.init();
        await this.pool.query(`CREATE UNIQUE INDEX idx_unique_mro_id ON ${this.tableName} (mro_id) WHERE mro_id > 0`)
    }

    permissions(){
        return {
            read: auth.MANAGE.id,
            write: auth.MANAGE.id,
            push: auth.MANAGE.id,
            pushAsync: auth.MANAGE.id,
        }
    }
    async write(args, opts={}){
        if (args.is_new){
            args.last_sync = new Date(1970, 1, 1);
        }
        return this._write(args, opts);
    }
    pushAsync(forced){
        this.push(forced).catch(e => {
            this.log.error(e.message);
        })
        return {
            message: "Sync started"
        }
    }
    async pushOne(id){
        const MroCategory = this.db.getModel('mro.category');
        const MroMfr = this.db.getModel('mro.manufacturer');
        const Product = this.db.getModel('product');
        const SalePrice = this.db.getModel('sale.price.item');
        const Setting = this.db.getModel('res.setting');
        const Unit = this.db.getModel('res.unit');

        let config = await Setting.read_to_object('integ.mro');

        function compare(a, b){
            if (!a || !b) return false;
            return a.trim().toLowerCase() == b.trim().toLowerCase();
        }
        const client = await MROClient.create_instance(this.db);
        let map = {id, mro_id: 0};
        try {
            map = await this.first([['id', '=', id]]);
            if (!map){
                map = {id, mro_id: 0}
            }
            //dung ham read de lay duoc thuoc tinh va nhieu thong tin khac.
            let product = await Product.read([['id', '=', id]]);
            product = product[0];
            if (!product){
                throw new Error("Product removed");
            }
            let cat = await MroCategory.get_mro_id(product.category_id);
            if (!cat.mro_id){
                throw new Error("Sync category first");
            }
            if (!product.manufacturer_id){
                throw new Error("Please set manufacturer id");
            }

            let mfr = await MroMfr.get_mro_id(product.manufacturer_id);
            if (!mfr.mro_id){
                throw new Error('Sync manufacturer first');
            }
            let sale_price_id = parseInt(config['integ.mro.default_sale_price']);
            let sale_price = await SalePrice.first([['product', '=', product.id], ['sale_price', '=', sale_price_id]]);
            //https://jira.synodus.com/browse/I23DALIBELBRC-45
            //lấy đơn vị tính từ trường default_uom thay vì lấy đơn vị cơ bản.
            let base_unit;
            if (product.default_uom > 0){
                base_unit = await Unit.findById(product.default_uom);
            }else{
                base_unit = await Product.get_base_unit(product.id);
            }
            
            let p = {
                mro_id: map.mro_id,
                category_id: cat.mro_id,
                sku: product.code,
                name: product.name,
                price: sale_price ? sale_price.price : product.list_price, //get from sale_price
                price_old: product.list_price,
                model_producer: product.manufacturer_code,
                page_catalog: product.catalog_page,
                brand_id: mfr.mro_id,
                origin: product.origin,
                attributes: cat.meta.attributes.map(a => {
                    let attr = product.attributes.find(at => compare(at.attribute_name, a.name));
                    return {
                        category_attribute_id: a.id,
                        value: attr ? attr.value : ""
                    }
                }),
                percent_vat: product.vat,
                price_vat: 1,
                warranty: product.mro_warranty,
                size: product.mro_size,
                keyword: product.mro_search_kewords,
                is_stop_sell: product.salable ? 0 : 1,
                unit: base_unit.name,
                //ship_weight: product.weight,
            }
            if (p.mro_id > 0){
                await client.update_product(p).then(async r => {
                    await this._write({
                        id: product.id,
                        message: "OK",
                        last_sync: new Date()
                    });
                }).catch(async e => {
                    this.log.error({stack: e.stack, message: e.message, response: e.response ? e.response.data : ''}, 'failed to update mro product');
                    await this._write({
                        id: product.id,
                        message: e.message,
                        last_sync: new Date()
                    });
                });
            }else{
                p.status = 0;
                await client.create_product(p).then(async r => {
                    product.mro_id = r.id;
                    await this._write({
                        id: product.id,
                        mro_id: r.id,
                        message: 'OK',
                        last_sync: new Date()
                    });
                }).catch(async e => {
                    await this._write({
                        id: product.id,
                        message: e.message,
                        last_sync: new Date()
                    });
                });
            }
        } catch (error) {
            await this._write({
                id: id,
                mro_id: map.mro_id,
                message: error.message,
                last_sync: new Date()
            });
            this.log.error({stack: error.stack, detail: error.message}, 'failed sync product');
        }
    }
    async push(forced){
        //get a list of product that need to sync.
        let sql = `SELECT pc.*, mc.mro_id FROM product pc JOIN mro_product mc ON pc.id = mc.id 
        WHERE mc.mro_id = 0 OR pc.updated_at > mc.last_sync OR mc.message <> 'OK'`;
        if (forced == true){
            sql = `SELECT pc.*, mc.mro_id FROM product pc JOIN mro_product mc ON pc.id = mc.id`;
        }
        let rs = await this.pool.query(sql);
        let products = rs.rows;
        const Queue = this.db.queue('mro-product');
        for(let product of products){
            try {
                await this.db.addJob(Queue, {id: product.id}, {
                    attempts: 5,
                    jobId: `update-mro-product-${product.id}`,
                    removeOnComplete: true,
                    removeOnFail: true,
                })
            } catch (error) {
                this.db.app.logger.error({err: error.message, product_id: product.id}, 'enqueue mro-product update job failed');
            }
        }
        return true;
    }

    /**
     * Convert mro product id to lilog product
     * @param {*} mro_id 
     * @returns 
     */
    async get_product(mro_id){
        const Product = this.db.getModel('product');
        let map = await this.first([['mro_id', '=', mro_id]]);
        if (map){
            return Product.findById(map.id);
        }
        let client = await MROClient.create_instance(this.db);
        //TODO:
        let product = await client.product(mro_id);
        let lilog_product = await Product.first([['code', '=', product.sku]]);
        if (lilog_product){
            this.log.info('new product map');
            map = await this.first([['id', '=', lilog_product.id]]);
            if (map){
                throw new Error('Mapping Loop');
            }
            await this.write({
                id: lilog_product.id,
                mro_id,
                last_sync: new Date(1970, 1, 1)
            })
            return lilog_product;
        }else{
            throw new Error("Product not found");
        }
    }
}

module.exports = MROProduct;