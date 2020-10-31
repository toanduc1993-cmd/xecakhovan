const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');

class WhWarehouseUser extends Model {
    constructor(db){
        super("wh_warehouse_user", {
            id: {pk: true, datatype: "serial", label: 'ID'},
            warehouse: {datatype: DATATYPES.INTEGER, relationship: {model: 'wh.warehouse', ondelete: "CASCADE"}, required: true, label: 'Kho'},
            party: {datatype: DATATYPES.INTEGER, relationship: {model: 'res.party', ondelete: "CASCADE"}, required: true, label: 'User'},
        }, db);
        this.name = 'wh.warehouse.user';
    }

    permissions(){
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE.id
        }
    }
    
    async write(args, options){
        return super.write(args, options);
    }
}

module.exports = WhWarehouseUser;