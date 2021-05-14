const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;

class PurchaseTpOrder extends Model {
    constructor(db){
        super("pu_tp_order", {
            id: {pk: true, datatype: DATATYPES.INTEGER, required, label: 'Vận đơn', relationship: {model: 'tp.order', ondelete: "CASCADE"}},
            purchase_order: {datatype: DATATYPES.INTEGER, required, label: 'Đơn mua', relationship: {model: 'pu.order', ondelete: "CASCADE"}},
        }, db);
    }

    permissions(){
        return {
        }
    }
}

module.exports = PurchaseTpOrder;