const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;

class PurchaseOrderReturnTpOrder extends Model {
    constructor(db){
        super("pu_order_return_tp_order", {
            id: {pk: true, datatype: DATATYPES.INTEGER, required, label: 'Vận đơn', relationship: {model: 'tp.order', ondelete: "CASCADE"}},
            order_return_id: {datatype: DATATYPES.INTEGER, required, label: 'Đơn trả hàng', relationship: {model: 'pu.order.return', ondelete: "CASCADE"}},
        }, db);
    }

    permissions(){
        return {
        }
    }
}

module.exports = PurchaseOrderReturnTpOrder;