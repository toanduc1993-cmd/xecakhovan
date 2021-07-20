const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;
class LiaFundTransferDetail extends Model {
    constructor(db){
        super("lia_customer_payment_detail", {
            id: {datatype: "serial", label: "ID", pk: true},
            payment: {datatype: DATATYPES.INTEGER, label: "Mã Thanh toán", required},
            amount: {datatype: DATATYPES.FLOAT, label: "Giá trị", required},
            order_id: {datatype: DATATYPES.INTEGER, label: 'ID đơn hàng', required},
            sale_liability: {datatype: DATATYPES.INTEGER, label: 'Phiếu công nợ', required},
            reference: {datatype: DATATYPES.SHORT_STRING, label: "Mã tham chiếu"},
        }, db);
    }
    permissions(){
        return {
            read: auth.VIEW,
            write: auth.PAYMENT,
        }
    }
}

module.exports = LiaFundTransferDetail;