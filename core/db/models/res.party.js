const {Model, DATATYPES} = require('./base');

class Party extends Model {
    constructor(db){
        super("res_party", {
            id: {pk: true, datatype: "serial", label: "ID"},
            name: {datatype: "VARCHAR(250)", required: true, label: "Name"},
            mobile: {datatype: DATATYPES.SHORT_STRING, label: "Mobile"},
            avatar: {datatype: DATATYPES.STRING, label: "Avatar"},
        }, db)
        this.name = "res.party";
        this.NOBODY = 1;
        this.PROTECT_ID_BELOW = 1;
    }

    permissions(){
        return {
            write: true,
            read: true
        }
    }
    
    async search(domains, options){
        options = options || {};
        domains = domains || [];
        if (options.q){
            domains.push(["name", "ilike", options.q])
        }
        let results = await super.search(domains, options);
        return results;
    }

    async init(){
        await super.init();
        await this.write({
            name: "Không",
            mobile: "",
        })
    }
}

module.exports = Party;