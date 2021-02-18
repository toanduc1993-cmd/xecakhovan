const Model= require('template-core').models.Model;
const DATATYPES = require('template-core').models.DATATYPES;
const auth = require('../auth');
const required = true;

class TpInventory extends Model {
    constructor(db){
        super("tp_inventory", {
            id: {pk: true, datatype: DATATYPES.INTEGER, relationship: {model: 'wh.inventory'}, label: 'ID'},
            status: {datatype: DATATYPES.SMALLINT, required, label: 'Trạng thái'},
        }, db);
        this.inventory = db.getModel('wh.inventory');
    }
    permissions(){
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE.id,
            delete: auth.DELETE.id,
        }
    }
    async search(domains, opts){
        let options = opts || {};
        options.joins = [
            {to: 'tp.inventory', by: 'id'}
        ]
        return this.inventory.search(domains, opts);
    }
}

module.exports = TpInventory;