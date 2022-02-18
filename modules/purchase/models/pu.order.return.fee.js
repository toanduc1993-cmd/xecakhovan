const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;
class PurchaseOrderReturnFee extends Model {
    constructor(db){
        super("pu_order_return_fee", {
            id: {pk: true, datatype: "serial", label: 'ID'},
            category: {datatype: DATATYPES.SHORT_STRING, required, label: "Mã"},
            reason: {datatype: DATATYPES.STRING, required, label: "Loại"},
            order_return_id: {datatype: DATATYPES.INTEGER, relationship: {model: 'pu.order.return', ondelete: "CASCADE"}},
            amount: {datatype: DATATYPES.FLOAT, required, label: "Mức"},
        }, db);
    }

    permissions(){
        return {
            read: auth.VIEW_ORDER.id,
            write: auth.CREATE_ORDER.id,
        }
    }

    categories(){
        const Enum = this.db.getModel('res.enum');
        return Enum.search([['category', '=', 'pu.order.return.fee']]);
    }
}

module.exports = PurchaseOrderReturnFee;