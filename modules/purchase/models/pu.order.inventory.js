const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;

class PurchaseOrderInventory extends Model {
    constructor(db){
        super("pu_order_inventory", {
            id: {pk: true, datatype: DATATYPES.INTEGER, required, label: 'Đơn mua', relationship: {model: 'pu.order', ondelete: "CASCADE"}},
            inventory: {datatype: DATATYPES.INTEGER, required, label: 'Phiếu nhập', relationship: {model: 'wh.inventory', ondelete: "CASCADE"}},
        }, db);
    }

    permissions(){
        return {
        }
    }
}

module.exports = PurchaseOrderInventory;