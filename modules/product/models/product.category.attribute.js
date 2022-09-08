const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');

class ProductCategory extends Model {
    constructor(db){
        super("product_category_attribute", {
            category_id: {pk: true, datatype: 'integer', relationship: {model: 'product.category'}},
            attribute_id: {pk: true, datatype: 'integer', relationship: {model: 'product.attribute'}},
            unit_id: {datatype: "integer", relationship: { model: 'res.unit'}}
        }, db)
    }
    permissions(){
        return {
            read: true,
            write: auth.MANAGE_CATEGORY.id
        }
    }
}

module.exports = ProductCategory;