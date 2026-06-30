const {Model, DATATYPES} = require('./base');

class ResourceSetting extends Model {
    constructor(db){
        super("res_setting", {
            id: {pk: true, datatype: DATATYPES.SHORT_STRING},
            name: {datatype: "VARCHAR(250)", required: true},
            description: {datatype: "VARCHAR(250)"},
            module: {datatype: "VARCHAR(100)", required: true},
            category: {datatype: DATATYPES.SHORT_STRING, required: true},
            datatype: {datatype: DATATYPES.SHORT_STRING}, //do not required for compatibility
            // TEXT (was VARCHAR(250)): settings như route.display_photo_types lưu JSON > 250 ký tự.
            // base Model tự ALTER COLUMN _value TYPE TEXT khi sync (VARCHAR→TEXT an toàn, không mất dữ liệu).
            _value: {datatype: DATATYPES.TEXT, required: true},
        }, db)
    }

    permissions(){
        return {
            read: true,
            write: "sys_manage"
        }
    }
    async _default_setting(){
        return this.write({
            id: 'sys.telegram.token',
            name: 'Telegram Bot Token',
            description: 'Telegram Chat bot token',
            module: 'system',
            category: 'notification',
            _value: '0'
        }, {write_only: true});
    }
    async sync(){
        await super.sync();
        await this._default_setting();
    }
    async init(){
        await super.init();
        await this._default_setting();
    }
    async write(args, options){
        let rs = await super.write(args, options);
        return rs;
    }
    async read(domains, options){
        let records = await super.search(domains, options);
        return records;
    }

    async readInt(id, def){
        try {
            let item = await this.findById(id);
            return parseInt(item._value);    
        } catch (error) {
            return def || null;
        }
    }
    async readStr(id){
        try{
            let item = await this.findById(id);
            return item._value;
        }catch(e){
            return null;
        }
    }

    async readBool(id){
        let val = await this.readStr(id);
        if (!val) return false;
        val = val.toLowerCase();
        return val == 'true' || val == '1';
    }            

    /**
     * 
     * @param {String} category 
     */
    async read_to_object(category){
        let settings = await this.search([['category', '=', category]]);
        let r = {};
        for(let s of settings){
            if (s.datatype == 'number'){
                r[s.id] = parseFloat(s._value) || 0
            }else{
                r[s.id] = s._value;
            }
        }
        return r;
    }
}

module.exports = ResourceSetting;