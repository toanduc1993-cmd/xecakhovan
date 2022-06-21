const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');

class MROAddress extends Model {
    constructor(db){
        super("mro_address", {
            id: {pk: true,  datatype: DATATYPES.INTEGER, label: "ID Xã"},
            lilog_id: {datatype: DATATYPES.INTEGER, unique: true, required: true, label: "ID lilog"},
        }, db)
    }
    permissions(){
        return {
            read: false,
            write: false,
            pull: auth.MANAGE.id,
            push_price: auth.MANAGE.id,
        }
    }
    async get_address(addr){
        let map = await this.findById(addr.ward_id);
        const AddressEntity = this.db.getModel('res.address.entity');
        const Address = this.db.getModel('res.address');
        let address = await Address.first([['ward_id', '=', map.lilog_id], ['line1', 'IEQ', addr.line1]]);
        if (address){
            return address;
        }else{
            let ward = await AddressEntity.findById(map.lilog_id);
            let district = await AddressEntity.findById(ward.parent);
            let province = await AddressEntity.findById(district.parent);
            address = {
                ward_id: ward.id,
                province_id: province.id,
                district_id: district.id,
                province: province.name,
                district: district.name,
                ward: ward.name,
                line1: addr.line1,
                country: 'vnm',
            }
            let a = await Address.write(address);
            address.id = a.id;
            return address;
        }
    }
}

module.exports = MROAddress;