const core = require('template-core');
const {DATATYPES, Model} = core.models;

const required = true;

class SaleOrderReturnInventory extends Model {
    constructor(db){
        super("sale_order_return_inventory", {
            id: {pk: true, datatype: DATATYPES.INTEGER, required, label: 'Đơn trả hàng', relationship: {model: 'sale.order.return', ondelete: "CASCADE"}},
            inventory: {datatype: DATATYPES.INTEGER, required, label: 'Phiếu nhập', relationship: {model: 'wh.inventory', ondelete: "CASCADE"}},
        }, db);
    }

    permissions(){
        return {
            read: true
        };
    }
}

module.exports = SaleOrderReturnInventory;