const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');

class ProductAttributeValue extends Model {
    constructor(db){
        super("product_attribute_values", {
            product_id: {pk: true, datatype: 'integer', relationship: {model: 'product'}},
            attribute_id: {pk: true, datatype: 'integer', relationship: {model: 'product.attribute'}},
            string_value: {datatype: "VARCHAR(5000)"},
            integer_value: {datatype: "integer"},
            double_value: {datatype: "DOUBLE PRECISION"},
            unit_id: {datatype: "integer", relationship: {model: 'res.unit'}}
        }, db);
    }

    permissions(){
        return {
            write: auth.MANAGE.id,
            read: auth.VIEW.id
        }
    }

    async write(args, options){
        const rs = await this._write(args, options);
        // console.log(args, rs);
        rs.product_id = args.product_id;
        rs.attribute_id = args.attribute_id;
        this._publish_change(rs);
        return rs;
    }
}

module.exports = ProductAttributeValue;