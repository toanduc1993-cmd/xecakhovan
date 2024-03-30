const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');
class WhInventoryHistory extends Model {
    constructor(db){
        super("wh_invt_history", {
            id: {pk: true, datatype: "serial", label: 'ID'},
            who: {datatype: DATATYPES.SHORT_STRING, required: true, label: "Username"},
            category: {datatype: DATATYPES.SHORT_STRING, required: true, label: "Nhóm"},
            action: {datatype: DATATYPES.STRING, required: true, label: "Hành động"},
            inventory: {datatype: DATATYPES.INTEGER, relationship: {model: 'wh.inventory', ondelete: "CASCADE"}},
            info: {datatype: DATATYPES.JSON, label: "Chi tiết"}
        }, db);
        this.name = 'wh.invt.history';
    }
    permissions(){
        return {
            view: true
        }
    }

    async write(args, opts){
        return this._write(args, opts, {no_db_log: true});
    }

    async view(id, opts){
        let limit = opts.perpage || 20;
        let offset = ((opts.page || 1) - 1) * limit;
        let items = await this.search([['inventory', '=', id]], {limit, offset});
        let total = await this.count([['inventory', '=', id]]);
        return{
            items,
            meta: {
                total: parseInt(total)
            }
        }
    }

}

module.exports = WhInventoryHistory;