const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');

class ProductAttribute extends Model {
    constructor(db){
        super("product_attribute", {
            id: {pk: true, datatype: "serial"},
            code: {datatype: "VARCHAR(50)", unique: true, required: true, label: "Mã"},
            datatype: {datatype: "VARCHAR(10)", required: true, label: "Kiểu dữ liệu"},
            display_name: {datatype: "VARCHAR(100)", required: true, label: "Tên"},
            display_order: {datatype: "integer", required: true, label: "Thứ tự"}
        }, db)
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

module.exports = ProductAttribute;