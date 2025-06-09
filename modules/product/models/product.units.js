const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');

class ProductUnit extends Model {
    constructor(db){
        super("product_units", {
            product: {pk: true, datatype: DATATYPES.INTEGER, relationship: {to: 'product', ondelete: 'CASCADE'}, label: 'ID sản phẩm'},
            unit: {pk: true, datatype: DATATYPES.INTEGER, relationship: {model: 'res.unit', ondelete: 'CASCADE'}, label: 'ID đơn vị'},
            barcode: {datatype: DATATYPES.STRING, label: "Barcode"},
        }, db);
        this.name = "product.units";
    }

    permissions(){
        return {
            write: auth.MANAGE.id,
            delete: auth.MANAGE.id,
            read: auth.VIEW.id
        }
    }

    async init(){
        await super.init();
        await this.pool.query('CREATE UNIQUE INDEX product_units_barcode ON product_units(barcode);');
    }

    async sync(){
        await super.sync();
        await this.pool.query('CREATE UNIQUE INDEX IF NOT EXISTS product_units_barcode ON product_units(barcode);');
    }

    async search(domains, opts={}){
        let items = await this._search(domains, opts, {});
        if (opts.fields && opts.fields.includes('product.barcode')){
            for(let item of items){
                if (!item.barcode && item.product_barcode){
                    item.barcode = item.product_barcode + '-' + item.unit;
                }
            }
        }
        return items;
    }

    async _publish_change(result, args){
        if (result.meta && result.meta.row_count > 0) {
            result.model = this.name;
            result.product = args.product;
            result.unit = args.unit;
            this.db.publish('model:change', JSON.stringify(result))
        }
    }

    async delete_list(map){
        let count = 0;
        try {
            for(let m of map){
                await this.remove([['product', '=', m.product], ['unit', '=', m.unit]]);
                count++;
            }    
        } catch (error) {
        }
        return {
            count
        }
    }
}

module.exports = ProductUnit;