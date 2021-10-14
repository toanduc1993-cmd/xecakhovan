const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');

class SupplierProduct extends Model {
    constructor(db){
        let product = db.getModel("product");
        super("product_supplier_product", {
            product: {pk: true, datatype: DATATYPES.INTEGER, relationship: {model: product, ondelete: "CASCADE"}, label: 'ID sản phẩm'},
            supplier: {pk: true, datatype: DATATYPES.INTEGER, relationship: {model: 'product.supplier', ondelete: "CASCADE"}, label: 'ID nhà cung cấp'},
            price: {datatype: DATATYPES.INTEGER, required: true, label: 'Giá'},  
        }, db);
        this.product = product;
    }

    permissions(){
        return {
            write: auth.MANAGE.id,
            read: auth.VIEW.id,
            delete_list: auth.MANAGE.id,
        }
    }

    async write(args, options){
        options = options || {};
        options.return = false;
        let count = await this.count([['product', '=', args.product], ['supplier', '=', args.supplier]]);
        args._update = count > 0;
        return super.write(args, options);
    }

    importable_fields(){
        let fields = super.importable_fields();
        fields.push({field: 'product_code', label: 'Mã sản phẩm'});
        return fields;
    }
    
    async _import(args, options){
        if (!args.product && args.product_code){
            let p = await this.product.findOne([['code', '=', args.product_code]]);
            args.product = p.id;
        }
        return this.write(args, options);
    }

    async delete_list(map){
        let count = 0;
        try {
            for(let m of map){
                await this.remove([['product', '=', m.product], ['supplier', '=', m.supplier]])
                count++;
            }    
        } catch (error) {
            
        }
        return {
            count
        }
    }
}

module.exports = SupplierProduct;