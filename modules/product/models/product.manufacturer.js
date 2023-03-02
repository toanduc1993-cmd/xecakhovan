const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');

class ProductCategory extends Model {
    constructor(db){
        super("product_manufacturer", {
            id: {pk: true, datatype: "serial"},
            name: {datatype: "VARCHAR(100)", required: true, label: "Tên"},
            code: {datatype: DATATYPES.STRING, label: "Mã Hãng SX", unique: true}
        }, db);
        this._query_search_fields = ['name'];
    }

    permissions(){
        return {
            write: auth.MANAGE.id,
            read: auth.VIEW.id
        }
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

module.exports = ProductCategory;