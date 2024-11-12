const core = require('template-core');
const { DATATYPES, Model } = core.models;
const numeral = require('numeral');
const moment = require('moment');

const auth = require('../auth');
const utils = core.utils;
const required = true;
class LiaFundTransfer extends Model {
    constructor(db) {
        super("lia_supplier_payment", {
            id: { datatype: "serial", label: "ID", pk: true },
            code: {datatype: DATATYPES.SHORT_STRING, required, label: "Mã"},
            supplier: { datatype: DATATYPES.INTEGER, label: "Nhà cung cấp", required, relationship: { model: 'product.supplier' } },
            amount: { datatype: DATATYPES.FLOAT, label: "Giá trị", required },
            value: { datatype: DATATYPES.FLOAT, label: "Còn lại", required },
            payment_method: { datatype: DATATYPES.SMALLINT, label: "Phương thức TT", required },
            notes: { datatype: DATATYPES.TEXT, label: "Ghi chú" },
            deleted: { datatype: DATATYPES.BOOLEAN, label: "Đã xóa", required, default: false },
            effective_date: {datatype: DATATYPES.TIMESTAMPTZ, label: "Ngày chứng từ"},
            owner: {datatype: DATATYPES.INTEGER, required, label: "Chủ hàng", relationship: {model: 'wh.storer'}},
            bank_account: {datatype: DATATYPES.INTEGER, label: "Tài khoản Ngân hàng", relationship: {model: 'lia.bank.account'}},
        }, db);
    }
    permissions() {
        return {
            read: auth.VIEW,
            write: false,
            pay: auth.PAYMENT,
            pay_return: auth.PAYMENT,
            cancel: auth.PAYMENT_CANCEL,
            pay_order: auth.PAYMENT,
        }
    }

    code(id){
        return "TT"+numeral(id).format('000000');
    }
    search(domains, opts){
        if (!domains){
            domains = [];
        }
        domains.unshift(['deleted', '=', false]);
        return this._search(domains, opts);
    }
    async write(args, options){
        if (!args.id){
            const Sequence = this.db.getModel('res.sequence');
            args.code = await Sequence.gen('lia.supplier.payment', args);
        }
        return this._write(args, options);
    }
    async _increase_value(client, id, amount){
        amount = utils.round(amount, 2);
        if (amount == 0) return null;
        let rs = await client.query({
            text: `UPDATE ${this.tableName} SET value=value+$2 WHERE id=$1 RETURNING value`,
            values: [id, amount]
        })
        let row = rs.rows[0];
        if (row.value < 0){
            throw new Error('Invalid payment');
        }
        return row;
    }

    async cancel(id){
        let payment = await this.findById(id);
        if (payment.deleted) return true;

        const Paydetail = this.db.getModel('lia.supplier.payment_detail');
        const OrderLia = this.db.getModel('pu.liability', this.context);
        const OrderRet = this.db.getModel('pu.order.return');

        let _client = await this.pool.connect();
        try {
            _client.query('BEGIN');
            if (payment.amount >= 0){
                let lines = await Paydetail.search([['payment', '=', id]], {_client});
                if (lines.length > 0){
                    let reversed = 0;
                    for(let line of lines){
                        if (line.amount <= 0) continue;
                        if (line.liability > 0){
                            reversed += line.amount;
                            await OrderLia._increase_payment(_client, line.liability, -line.amount);
                        }else if (line.obj_class == 'pu.order.return'){
                            reversed += line.amount;
                            await OrderRet._increase_payment(_client, line.obj_id, -line.amount);
                        }else if (line.order_id > 0){
                            reversed += line.amount;
                        }
                    }
                    let balance_moved = reversed + payment.value - payment.amount;
                    if (balance_moved > 0){
                        let p = await this.first([['supplier', '=', payment.supplier], ['owner', '=', payment.owner], ['id', '<>', payment.id]], {_client});
                        if (p){
                            await this._increase_value(_client, p.id, balance_moved);
                        }else{
                            //throw new Error('Không thể hủy phiếu này');
                        }
                    }else if (balance_moved < 0){
                        let remain = -balance_moved;
                        //tru vao so du tai khoan.
                        let unused = await this.unused(payment.supplier, payment.owner, {_client});
                        let remain_balance = unused.reduce((prev, item) => { return prev + item.value}, 0);
                        if (remain > remain_balance){
                            throw new Error('Không thể hủy phiếu thanh toán này.');
                        }
                        for(let p of unused){
                            let c = Math.min(remain, p.value);
                            if (c <= 0){continue}
                            await this._increase_value(_client, p.id, -c);
                            remain -= c;
                            if (remain <= 0){
                                break;
                            }
                        }
                    }
                }
            }
            await super.write({id, deleted: true}, {_client});
            this.db.log(this.user.username, 'Hủy phiếu thanh toán ' + payment.code, 'lia.supplier.payment.cancel', {code: payment.code}, payment.id)
            await _client.query('COMMIT');
        } catch (error) {
            await _client.query('ROLLBACK');
            throw error;
        } finally {
            _client.release();
        }
        return payment;
    }
    async unused(supplier, owner, opts){
        return this.search([['supplier', '=', supplier], ['owner', '=', owner], ['value', '>', 0], ['deleted', '=', false]], opts);
    }
    async pay(args) {
        const Order = this.db.getModel('pu.order', this.context);
        const Detail = this.db.getModel('lia.supplier.payment_detail');
        const OrderLia = this.db.getModel('pu.liability', this.context);

        args.orders = args.orders.filter(o => o.amount > 0);
        if (args.amount < 0 && args.orders.length > 0){
            throw new Error('Không thể thu số nhỏ hơn 0');
        }
        if (args.amount <= 0 && args.orders.length == 0){
            throw new Error('Không thể thu số nhỏ hơn 0');
        }
        let unused = await this.unused(args.supplier, args.owner);
        let remain_balance = unused.reduce((prev, item) => { return prev + item.value}, 0);
        let total_used = args.orders.reduce((prev, item) => { return prev + item.amount}, 0);
        if (args.amount + remain_balance < total_used){
            args.amount = total_used - remain_balance;
        }
        //move all unsed balance to this payment notes.
        args.value = args.amount + remain_balance - total_used;
        args.deleted = false;
        if (args.value < 0){
            throw new Error('Invalid data');
        }

        let _client = await this.pool.connect();
        await _client.query("BEGIN");
        try {
            if (args.effective_date){
                if (moment(args.effective_date).diff(moment(), 'day') == 0){
                    args.effective_date = new Date();
                }else{
                    args.effective_date = moment(args.effective_date).endOf('date').toDate();
                }
            }else{
                args.effective_date = new Date();
            }
            let rs = await this.write(args, {_client});
            //all previous unused balance to 0
            for(let payment of unused){
                let amount = payment.value;
                await this._increase_value(_client, payment.id, -amount);
                await Detail.write({
                    payment: payment.id,
                    amount,
                    reference: 'PTT #' + rs.id,
                    liability: 0,
                    order_id: 0,
                    obj_class: 'lia.supplier.payment',
                    obj_id: rs.id,
                });
            }
            let used = 0;
            for(let order of args.orders){
                let _order = await OrderLia.findById(order.id);
                //dam bao thanh toan cho dung khach hang.
                let purchase_order = await Order.findById(_order.purchase_order);
                if (purchase_order.supplier != args.supplier){
                    throw new Error('Invalid supplier payment');
                }
                if (purchase_order.owner != args.owner){
                    throw new Error('Chủ hàng không hợp lệ');
                }
                
                if (_order.amount > _order.paid_amount){
                    await OrderLia._increase_payment(_client, _order.id, order.amount);
                    used += order.amount;
                    await Detail.write({
                        payment: rs.id, 
                        amount: order.amount, 
                        order_id: _order.purchase_order, 
                        liability: _order.id,
                        reference: _order.code,
                        obj_class: 'pu.liability',
                        obj_id: _order.id,
                    }, {_client});

                    await Order._update_payment_status(_client, purchase_order);
                }
            }
            await _client.query("COMMIT");
            _client.emit('committed');
            await this.db.log(this.user.username, 'Lập phiếu thu', 'lia.supplier.pay', args, rs.id);
            return rs;
        } catch (e) {
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }
    }
    async pay_order(args) {
        const Order = this.db.getModel('pu.order', this.context);
        const Detail = this.db.getModel('lia.supplier.payment_detail');
        const Notes = this.db.getModel('res.notes', this.context);
        if (args.amount <= 0){
            throw new Error('Đặt cọc phải lớn hơn 0');
        }
        let pu_order = await Order.findById(args.order_id);
        
        let payments = await Detail.get_order_payment(pu_order.id);
        let payment_total = payments.reduce((prev, p) => { return prev + p.amount}, 0);
        if (payment_total + args.amount > pu_order.total_cost){
            throw new Error('Đặt cọc vượt quá giá trị đơn mua');
        }

        //tinh cong no cua don nay trong phieu cong no.
        const Lia = this.db.getModel('pu.liability', this.context);
        let liabilities = await Lia.search([['purchase_order', '=', pu_order.id]]);
        const amount = liabilities.reduce((prev, l) => { return prev + l.amount; }, 0);
        
        if (pu_order.total_cost - amount < args.amount){
            throw new Error("Đặt cọc vượt quá giá trị đơn mua");
        }

        if (pu_order._status.prepaid !== true){
            throw new Error('Không thể đặt cọc ở trạng thái ' + pu_order._status.text);
        }
        //move all unsed balance to this payment notes.
        args.value = 0;
        args.deleted = false;
        args.owner = pu_order.owner;
        args.supplier = pu_order.supplier;
        let _client = await this.pool.connect();
        await _client.query("BEGIN");
        try {
            if (args.effective_date){
                if (moment(args.effective_date).diff(moment(), 'day') == 0){
                    args.effective_date = new Date();
                }else{
                    args.effective_date = moment(args.effective_date).endOf('date').toDate();
                }
            }else{
                args.effective_date = new Date();
            }
            let rs = await this.write(args, {_client});
            //luu lich su
            await Notes.write({
                oid: 'pu.order:' + pu_order.id,
                content: `Thanh toán trước bằng phiếu ${args.code}: ` + numeral(args.amount).format('0,0.00') + '₫',
            }, {_client});
            //đã thanh toán 1 phần
            await Order._write({id: pu_order.id, payment_status: 20});
            
            await Detail.write({
                payment: rs.id, 
                amount: args.amount, 
                order_id: pu_order.id, 
                liability: 0,
                reference: pu_order.code,
                obj_class: 'pu.order',
                obj_id: pu_order.id,
            }, {_client});
            await _client.query("COMMIT");
            _client.emit('committed');
            await this.db.log(this.user.username, 'Lập phiếu thu', 'lia.supplier.pay', args, rs.id);
            return rs;
        } catch (e) {
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }
    }
    async pay_return(args) {
        if (args.amount < 0){
            throw new Error('Không thể thu số nhỏ hơn 0');
        }
        let _client = await this.pool.connect();
        args.orders = args.orders.filter(o => o.amount > 0);
        if (args.orders.length < 1){
            throw new Error('Hãy chọn ít nhất một phiếu để thanh toán');
        }
        await _client.query("BEGIN");
        try {
            let rs = await this._pay_return(args, _client);
            await _client.query("COMMIT");
            _client.emit('committed');
            await this.db.log(this.user.username, 'Lập phiếu chi', 'lia.supplier.pay_return', args, rs.id);
            return rs;
        } catch (e) {
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }
    }

    async _pay_return(args, _client){
        const Detail = this.db.getModel('lia.supplier.payment_detail');
        const OrderReturn = this.db.getModel('pu.order.return', this.context);
        args.value = 0;
        args.deleted = false;
        if (args.effective_date){
            if (moment(args.effective_date).diff(moment(), 'day') == 0){
                args.effective_date = new Date();
            }else{
                args.effective_date = moment(args.effective_date).endOf('date').toDate();
            }
        }else{
            args.effective_date = new Date();
        }
        args.payment_type = "TH";
        let rs = await this.write(args, {_client});
        let used = 0;
        for(let order of args.orders){
            let _order = await OrderReturn.findById(order.id);
            if (_order.supplier != args.supplier){
                throw new Error('Invalid supplier payment');
            }
            if (_order.owner != args.owner){
                throw new Error('Chủ hàng không hợp lệ');
            }
            if (order.amount <= (_order.amount - _order.paid)){
                //should implement and use increase method.
                await OrderReturn._increase_payment(_client, order.id, order.amount);
                used += order.amount;
                await Detail.write({
                    payment: rs.id, 
                    amount: order.amount, 
                    order_id: 0, //day la phieu tra hang chu khong phai don hang.
                    liability: 0,
                    reference: _order.code,
                    obj_class: 'pu.order.return',
                    obj_id: order.id,
                }, {_client});
            }
        }
        //update value for this payment.
        await this.write({
            id: rs.id, amount: -used,
        }, {_client});
        return rs;
    }
}

module.exports = LiaFundTransfer;