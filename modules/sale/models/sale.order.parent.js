const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;

class SaleOrderParent extends Model {
    constructor(db){
        super("sale_order_parent", {
            id: {pk: true, datatype: DATATYPES.INTEGER, required, label: 'Đơn hàng', relationship: {model: 'sale.order', ondelete: "CASCADE"}},
            parent: {datatype: DATATYPES.INTEGER, required, label: 'Đơn gốc', relationship: {model: 'sale.order', ondelete: "CASCADE"}},
            seq: {datatype: DATATYPES.SMALLINT, required, default: 1, label: 'Thứ tự'},
        }, db);
    }

    permissions(){
        return {
        }
    }
}

module.exports = SaleOrderParent;