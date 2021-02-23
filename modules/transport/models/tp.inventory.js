const Model= require('template-core').models.Model;
const DATATYPES = require('template-core').models.DATATYPES;
const auth = require('../auth');
const required = true;

class TpInventory extends Model {
    constructor(db){
        super("tp_inventory", {
            id: {pk: true, datatype: DATATYPES.INTEGER, relationship: {model: 'wh.inventory', ondelete: 'CASCADE'}, label: 'ID'},
            status: {datatype: DATATYPES.SMALLINT, required, label: 'Trạng thái'},
        }, db);
        this.inventory = db.getModel('wh.inventory');
        this.status = {
            TP_CREATED: {id: 10, text: 'Đã tạo đơn vận'},
            TP_SEMI_CREATED: {id: 9, text: 'Tạo đơn vận cho một phần'},
        }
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
            {to: 'tp.inventory', by: 'id', as: 'tp_inventory'}
        ]
        return this.inventory.search(domains, options);
    }
}

module.exports = TpInventory;