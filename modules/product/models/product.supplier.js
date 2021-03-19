const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');

class SupplierProduct extends Model {
    constructor(db, supplier){
        let product = db.getModel("product");
        super("product_supplier_product", {
            product: {pk: true, datatype: DATATYPES.INTEGER, relationship: {model: product, ondelete: "CASCADE"}, label: 'ID sản phẩm'},
            supplier: {pk: true, datatype: DATATYPES.INTEGER, relationship: {model: supplier, ondelete: "CASCADE"}, label: 'ID nhà cung cấp'},
            price: {datatype: DATATYPES.INTEGER, required: true}  
        }, db);
        this.product = product;
    }

    permissions(){
        return {
            write: auth.MANAGE.id,
            read: auth.VIEW.id
        }
    }

    write(args, options){
        options = options || {};
        options.return = false;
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
}

class Supplier extends Model {
    constructor(db){
        super("product_supplier", {
            id: {pk: true, datatype: "serial", label: 'ID'},
            name: {datatype: "VARCHAR(100)", required: true, label: 'Tên'},
            code: {datatype: DATATYPES.SHORT_STRING, unique: true, required: true, label: 'Mã'},
            active: {datatype: DATATYPES.BOOLEAN, required: true, label: 'Hoạt động'},
            fullname: {datatype: DATATYPES.STRING, label: 'Tên đầy đủ'},
            website: {datatype: DATATYPES.STRING, label: 'Website'},
            email: {datatype: DATATYPES.STRING, label: 'Email'},
            phone: {datatype: DATATYPES.SHORT_STRING, label: 'Số điện thoại'},
            tax_id: {datatype: DATATYPES.STRING, label: 'Mã số thuế'},
            address: {datatype: DATATYPES.INTEGER, relationship: {model: 'res.address'}, label: 'Địa chỉ'},
        }, db);
        this.products = new SupplierProduct(db, this);
        db.register_instance('supplier.product', this.products);
    }

    permissions(){
        return {
            write: auth.MANAGE.id,
            read: auth.VIEW.id
        }
    }
}

module.exports = Supplier;