const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;

class SaleQuotationOrder extends Model {
    constructor(db){
        super("sale_order_quotation", {
            id: {pk: true, datatype: DATATYPES.INTEGER, required, label: 'Đơn hàng', relationship: {model: 'sale.order', ondelete: "CASCADE"}},
            quotation: {datatype: DATATYPES.INTEGER, required, label: 'Báo giá', relationship: {model: 'sale.quotation', ondelete: "CASCADE"}},
        }, db);
    }

    permissions(){
        return {
        }
    }
}

module.exports = SaleQuotationOrder;