const core = require('template-core');
const { DATATYPES, Model } = core.models;
const numeral = require('numeral');

const auth = require('../auth');
const required = true;
class LiaFundTransfer extends Model {
    constructor(db) {
        super("lia_customer_payment", {
            id: { datatype: "serial", label: "ID", pk: true },
            customer: { datatype: DATATYPES.INTEGER, label: "Khách hàng", required, relationship: { model: 'wh.customer' } },
            amount: { datatype: DATATYPES.FLOAT, label: "Giá trị", required },
            value: { datatype: DATATYPES.FLOAT, label: "Còn lại", required },
            payment_method: { datatype: DATATYPES.SMALLINT, label: "Phương thức TT", required },
            notes: { datatype: DATATYPES.TEXT, label: "Ghi chú" },
            deleted: { datatype: DATATYPES.BOOLEAN, label: "Đã xóa", required, default: false },
        }, db);
    }
    permissions() {
        return {
            read: auth.VIEW,
            write: false,
            pay: auth.PAYMENT,
        }
    }

    code(id){
        return "TT"+numeral(id).format('000000');
    }

    pay(args) {
        const Order = this.db.getModel('sale.order', this.context);
        const History = this.db.getModel('sale.order.history');
        const Detail = this.db.getModel('lia.customer.payment_detail');
        let _client = await this.pool.connect();
        await _client.query("BEGIN");
        try {
            args.value = 0;
            let rs = await this.write(args, {_client});
            let used = 0;
            for(let order of args.orders){
                let _order = await Order.findById(order.id);
                if (_order.total_receivable > _order.received){
                    let r = await Order._increase_payment(_client, _order.id, order.amount);
                    if (r.received > r.total_receivable){
                        throw new Error("Invalid payment");
                    }
                    used += order.amount;
                    await Order._write({id, payment_status: r.received == r.total_receivable ? 80 : 20}, {_client});
                    await History.write({
                        order_id: _order.id,
                        category: 'payment.confirm',
                        action: `Thanh toán từ phiếu thu ${code(rs.id)}: ` + numeral(order.amount).format('0,0.00') + '₫',
                        who: this.user.username,
                        info: {amount: order.amount, payment: rs.id}
                    }, {_client});
                    await Detail.write({
                        payment: rs.id, 
                        amount: args.amount, 
                        order_id: _order.id, 
                        reference: _order.code
                    }, {_client});
                }
            }
            let value = args.amount - used;
            if (value > 0){
                //in most case, this will not be reached.
                await this.write({id: rs.id, value});
            }
            await _client.query("COMMIT");
            _client.emit('committed');
            await this.db.log(this.user.username, 'Lập phiếu thu', 'lia.customer.pay', args, rs.id);
            return rs;
        } catch (e) {
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }
    }

}

module.exports = LiaFundTransfer;