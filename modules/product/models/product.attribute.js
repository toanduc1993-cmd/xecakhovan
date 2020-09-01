const {Model, DATATYPES} = require('template-core').models;

class ProductAttribute extends Model {
    constructor(db){
        super("product_attribute", {
            id: {pk: true, datatype: "serial"},
            code: {datatype: "VARCHAR(50)", unique: true, required: true},
            datatype: {datatype: "VARCHAR(10)", required: true},
            display_name: {datatype: "VARCHAR(100)", required: true},
            display_order: {datatype: "integer", required: true}
        }, db)
    }
    async init(){
        await super.init();
    }
    async write(args, options){
        let rs = await super.write(args, options);
        return rs;
    }
    async read(domains, options){
        let records = await super.search(domains, options);
        return records;
    }
}

module.exports = ProductAttribute;