const {Model, DATATYPES} = require('./base');
const required = true;
class AddressEntity extends Model {
    constructor(db){
        super("res_address_entity", {
            id: {pk: true, datatype: "serial"},
            country: {datatype: "VARCHAR(3)", required},
            parent: {datatype: DATATYPES.INTEGER, relationship: {to: "res_address_entity"}},
            name: {datatype: DATATYPES.SHORT_STRING, required},
            prefix: {datatype: DATATYPES.SHORT_STRING, required}
        }, db)
        this.PROTECT_ID_BELOW = 0;
        this._query_search_fields = ['name']
    }

    permissions(){
        return {
            read: true,
            write: 'res_address'
        }
    }
}

module.exports = AddressEntity;