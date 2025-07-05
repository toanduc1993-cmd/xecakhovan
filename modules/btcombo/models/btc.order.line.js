const core = require('template-core');
const {DATATYPES, Model} = core.models;
const required = true;
const auth = require('../auth');

class BtcOrderLine extends Model {
    constructor(db){
        super("btc_order_line", {
            id: {pk: true, datatype: DATATYPES.SERIAL, label: "ID"},
            order_id: {datatype: DATATYPES.INTEGER, required, label: 'Đơn hàng', relationship: {model: 'btc.order', ondelete: 'CASCADE'}},
            product: {datatype: DATATYPES.INTEGER, required, label: "Sản phẩm", relationship: {model: 'product'}},
            quantity: {datatype: DATATYPES.FLOAT, required, label: "Số lượng"},
            price: {datatype: DATATYPES.FLOAT, required, label: "Giá"},
            cost: {datatype: DATATYPES.FLOAT, label: "Thành tiền", sql: "quantity * price"},
        }, db);
    }

    permissions(){
        return {
            write: auth.CREATE_ORDER,
            read: auth.VIEW,
        }
    }
}

module.exports = BtcOrderLine;