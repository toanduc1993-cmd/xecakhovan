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
            lat: {datatype: DATATYPES.FLOAT, label: 'Latitude'},
            lng: {datatype: DATATYPES.FLOAT, label: 'Longitude'},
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

    async find_or_create(addr){
        let ad = await this.first([['ward_id', '=', addr.ward_id], ['line1', 'IEQ', addr.line1]]);
        if (ad){
            return ad;
        }
        //create new address
        const Entity = this.db.getModel('res.address.entity');
        const ward = await Entity.findById(addr.ward_id);
        const ward_parent = ward.parent ? await Entity.findById(ward.parent) : 1;
        let address = {};
        if (ward_parent.parent){
            //đây là huyện cũ.
            const province = await Entity.findById(ward_parent.parent);
            address = {
                country: 'vnm',
                province: province.name,
                province_id: province.id,
                district: ward_parent.name,
                district_id: ward_parent.id,
                ward: ward.name,
                ward_id: ward.id,
                line1: addr.line1
            }
        }else{
            //ward_parent là tỉnh.
            address = {
                country: 'vnm',
                province: ward_parent.name,
                province_id: ward_parent.id,
                district: '',
                district_id: 1,
                ward: ward.name,
                ward_id: ward.id,
                line1: addr.line1
            }
        }
        let a = await this.write(address);
        address.id = a.id;
        return address;
    }

    async add_mine(args){
        args.party = this.user.party_id;
        return this.write(args, {});
    }

    async my_address(){
        return this.search([['party', '=', this.user.party_id]], {});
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
            if (record.district_id == 1){
            }else{
                record.ward = `${record.ward} (${record.district})`
            }
            record.display_text = [record.line1, record.ward, record.province].filter(i => !!i).join(", ");
        }
        return results;
    }

    format_display_text(record){
        if (record.district_id == 1){
        }else{
            record.ward = `${record.ward} (${record.district})`
        }
        return [record.line1, record.ward, record.province].filter(i => !!i).join(", ");
    }

    async write(data, options={}){
        const Entity = this.db.getModel('res.address.entity');
        //từ ngày 1.7.2025, Việt Nam không còn huyện nữa.
        if (!data.district_id){
            data.district_id = 1;
        }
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