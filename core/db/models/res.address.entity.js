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
            write: 'res_address',
            list: true,
        }
    }

    async list(args, options){
        let entities = await this.search(args, options);
        return entities.map(e => {
            return {
                id: e.id,
                name: e.name ? (e.prefix + ' ' + e.name) : '(EMPTY)'
            }
        });
    }
}

module.exports = AddressEntity;