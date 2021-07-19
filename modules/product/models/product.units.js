const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');

class ProductUnit extends Model {
    constructor(db){
        super("product_units", {
            product: {pk: true, datatype: DATATYPES.INTEGER, relationship: {to: 'product', ondelete: 'CASCADE'}, label: 'ID sản phẩm'},
            unit: {pk: true, datatype: DATATYPES.INTEGER, relationship: {model: 'res.unit', ondelete: 'CASCADE'}, label: 'ID đơn vị'},
        }, db);
        this.name = "product.units";
    }

    permissions(){
        return {
            write: auth.MANAGE.id,
            read: auth.VIEW.id
        }
    }
}

module.exports = ProductUnit;