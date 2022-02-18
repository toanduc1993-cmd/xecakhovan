const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;

class SaleTpOrder extends Model {
    constructor(db){
        super("sale_tp_order_map", {
            id: {pk: true, datatype: DATATYPES.SERIAL, label: "ID"},
            tp_order: {datatype: DATATYPES.INTEGER, required, label: 'Vận đơn', relationship: {model: 'tp.order', ondelete: "CASCADE"}},
            sale_order: {datatype: DATATYPES.INTEGER, required, label: 'Đơn hàng', relationship: {model: 'sale.order', ondelete: "CASCADE"}},
        }, db);
    }

    permissions(){
        return {
        }
    }
}

module.exports = SaleTpOrder;