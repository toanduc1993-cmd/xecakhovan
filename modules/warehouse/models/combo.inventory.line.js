const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;
class ComboInventoryLine extends Model {
    constructor(db){
        super("combo_inventory_line", {
            id: {pk: true, datatype: DATATYPES.BIG_SERIAL, label: 'ID'},
            inv_line: {datatype: DATATYPES.INTEGER, required, label: "Inventory Line", relationship: {model: 'wh.inventory.line', ondelete: "CASCADE"}},
            source_batch: {datatype: DATATYPES.INTEGER, required, label: "Batch Id", relationship: {model: 'wh.inventory.line', ondelete: "CASCADE"}},
            quantity: {datatype: DATATYPES.FLOAT, required, label: 'Số lượng'},
        }, db);
    }

    permissions(){
        return {
            read: auth.VIEW_ORDER.id,
        }
    }
}

module.exports = ComboInventoryLine;