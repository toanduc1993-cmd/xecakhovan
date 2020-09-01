const {Model, DATATYPES} = require('./base');

class ResourceSetting extends Model {
    constructor(db){
        super("res_setting", {
            id: {pk: true, datatype: DATATYPES.SHORT_STRING},
            name: {datatype: "VARCHAR(250)", required: true},
            description: {datatype: "VARCHAR(250)"},
            module: {datatype: "VARCHAR(100)", required: true},
            category: {datatype: DATATYPES.SHORT_STRING, required: true},
            _value: {datatype: "VARCHAR(250)", required: true},
        }, db)
    }

    permissions(){
        return {
            read: true,
            write: "model_settings_write"
        }
    }

    async write(args, options){
        let rs = await super.write(args, options);
        return rs;
    }
    async read(domains, options){
        let records = await super.search(domains, options);
        return records;
    }

    async readInt(id){
        let item = await this.findById(id);
        return parseInt(item._value);
    }
    async readStr(id){
        let item = await this.findById(id);
        return item._value;
    }
}

module.exports = ResourceSetting;