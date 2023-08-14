const {Model, DATATYPES} = require('./base');
const required = true;
const AddressEntity = require('./res.address.entity');
const Party = require('./res.party');

class Address extends Model {
    constructor(db){
        let entity = new AddressEntity(db);
        let party = new Party(db);
        super("res_address", {
            id: {pk: true, datatype: "serial"},
            country: {datatype: "VARCHAR(3)", required: true},
            province: {datatype: DATATYPES.SHORT_STRING},
            province_id: {datatype: DATATYPES.INTEGER, relationship: {model: entity, ondelete: "CASCADE"}, required},
            district: {datatype: DATATYPES.SHORT_STRING},
            district_id: {datatype: DATATYPES.INTEGER, relationship: {model: entity, ondelete: "CASCADE"}, required},
            ward: {datatype: DATATYPES.SHORT_STRING},
            ward_id: {datatype: DATATYPES.INTEGER, relationship: {model: entity, ondelete: "CASCADE"}, required},
            line1: {datatype: DATATYPES.STRING},
            line2: {datatype: DATATYPES.SHORT_STRING},
            party: {datatype: DATATYPES.INTEGER, relationship: {model: party, ondelete: "CASCADE"}}
        }, db)
        this.entities = entity;
        this.countries = {
            VNM: {code: "vnm", name: "Việt Nam"}
        }
        this.app = db.app;
        this.NO_ADDRESS = 1;
        this.PROTECT_ID_BELOW = 1;
    }
    
    permissions(){
        return {
            write: "res_address",
            read: "res_address",
            add_mine: true,
            my_address: true
        }
    }

    async add_mine(args){
        args.party = this.user.party_id;
        return this.write(args, {});
    }

    async my_address(){
        let results = await super.search([['party', '=', this.user.party_id]], {});
        for(let record of results){
            record.display_text = [record.line1, record.ward, record.district, record.province].filter(i => !!i).join(", ");
        }
        return results;
    }

    async search(domains, options){
        if (!options){
            options = {};
        }
        if (options.q){
            domains = domains || [];
            domains.push("|")
            domains.push(["line1", "ilike", options.q])
            domains.push(["ward", "ilike", options.q])
        }
        let results = await super.search(domains, options);
        for(let record of results){
            record.display_text = [record.line1, record.ward, record.district, record.province].filter(i => !!i).join(", ");
        }
        return results;
    }

    async write(data, options={}){
        const Entity = this.db.getModel('res.address.entity');
        if (data.ward_id){
            const ward = await Entity.findById(data.ward_id);
            data.ward = ward.name;
        }
        return this._write(data, options);
    }

    async init(){
        await super.init();
        //create default address
        await this.entities.write({
            country: "vnm", name: "Không có", prefix: "-", _insert: true
        });
        await this.write({
            country: "vnm",
            province: "",
            district: "",
            ward: "",
            line1: "Không có",
            province_id: 1,
            district_id: 1,
            ward_id: 1,
            _insert: true
        });
    }
}

module.exports = Address;