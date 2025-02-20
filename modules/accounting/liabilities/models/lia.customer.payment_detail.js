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
            notes: {datatype: DATATYPES.STRING, label: "Ghi chú"},
        }, db);
    }
    permissions(){
        return {
            read: auth.VIEW,
            write: auth.PAYMENT,
            get_order_payment: auth.VIEW,
        }
    }

    async get_prepaid(order_id){
        return this.search([['order_id', '=', order_id], ['sale_liability', '=', 0], ['amount', '>', 0], ['payment.deleted', '=', false]], {
            joins: [
                {to: 'lia.customer.payment', by: 'payment', as: 'payment'}
            ]
        });
    }

    async get_order_payment(order_id){
        return this.search([['order_id', '=', order_id], ['amount', '>', 0], ['payment.deleted', '=', false]], {
            joins: [
                {to: 'lia.customer.payment', by: 'payment', as: 'payment'}
            ]
        });
    }
}

module.exports = LiaFundTransferDetail;