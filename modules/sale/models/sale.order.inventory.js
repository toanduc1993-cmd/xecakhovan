const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;

class SaleOrderInventory extends Model {
    constructor(db){
        super("sale_order_inventory", {
            id: {pk: true, datatype: DATATYPES.INTEGER, required, label: 'Đơn hàng', relationship: {model: 'sale.order', ondelete: "CASCADE"}},
            inventory: {datatype: DATATYPES.INTEGER, required, label: 'Phiếu xuất', relationship: {model: 'wh.inventory', ondelete: "CASCADE"}},
        }, db);
    }

    permissions(){
        return {
        }
    }
}

module.exports = SaleOrderInventory;