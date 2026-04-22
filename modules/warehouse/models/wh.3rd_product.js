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
        }
    }

    async get_product_id(third_party, id){
        let products = await this.search([['third_party', '=', third_party], ['other_product_id', '=', id]]);
        return products[0];
    }
}

module.exports = WhLocation;
