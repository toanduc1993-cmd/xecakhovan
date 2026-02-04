const core = require('template-core');
const { DATATYPES, Model } = core.models;
const numeral = require('numeral');
const moment = require('moment');

const auth = require('../auth');
const utils = core.utils;
const required = true;
class LiaFundTransfer extends Model {
    constructor(db) {
        super("lia_customer_payment", {
            id: { datatype: "serial", label: "ID", pk: true },
            code: {datatype: DATATYPES.SHORT_STRING, required, label: "Mã"},
            customer: { datatype: DATATYPES.INTEGER, label: "Khách hàng", required, relationship: { model: 'wh.customer' } },
            amount: { datatype: DATATYPES.FLOAT, label: "Giá trị", required },
            value: { datatype: DATATYPES.FLOAT, label: "Còn lại", required },
            payment_method: { datatype: DATATYPES.SMALLINT, label: "Phương thức TT", required },
            notes: { datatype: DATATYPES.TEXT, label: "Ghi chú" },
            deleted: { datatype: DATATYPES.BOOLEAN, label: "Đã xóa", required, default: false },
            effective_date: {datatype: DATATYPES.TIMESTAMPTZ, label: "Ngày chứng từ"},
            owner: {datatype: DATATYPES.INTEGER, required, label: "Chủ hàng", relationship: {model: 'wh.storer'}},
            bank_account: {datatype: DATATYPES.INTEGER, label: "Tài khoản Ngân hàng", relationship: {model: 'lia.bank.account'}},
            bank_ft: {datatype: DATATYPES.STRING, label: "Số FT"},
            created_by: {datatype: DATATYPES.STRING, label: "Người tạo"},
        }, db);
    }
    permissions() {
        return {
            read: auth.VIEW,
            write: false,
            import: auth.PAYMENT,
            pay: auth.PAYMENT,
            pay_return: auth.PAYMENT,
            cancel: auth.PAYMENT_CANCEL,
            pay_order: auth.PAYMENT,
            pay_order_back: auth.PAYMENT,
            search_orders: auth.PAYMENT,
        }
    }

    code(id){
        return "TT"+numeral(id).format('000000');
    }
    search(domains, opts){
        if (!domains){
            domains = [];
        }
        if (!domains.find(d => d[0].indexOf('deleted') >= 0)){
            domains.unshift(['deleted', '=', false]);
        }
        return this._search(domains, opts);
    }
    async write(args, options={}){
        if (!args.id){
            const Sequence = this.db.getModel('res.sequence');
            args.code = await Sequence.gen('lia.customer.payment', args);
            if (options._code_postfix){
                args.code += options._code_postfix;
            }
            args.created_by = this.user ? this.user.username : null;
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
        if (isNaN(row.value) || row.value < 0){
            throw new Error('Invalid payment');
        }
        return row;
    }

    async cancel(id){
        let payment = await this.findById(id);
        if (payment.deleted) return true;

        const Paydetail = this.db.getModel('lia.customer.payment_detail');
        const Order = this.db.getModel('sale.order', this.context);
        const OrderLia = this.db.getModel('sale.liability');
        const OrderReturn = this.db.getModel('sale.order.return', this.context);
        let _client = await this.pool.connect();
        try {
            _client.query('BEGIN');
            //Phiếu thu
            if (payment.amount >= 0){
                let lines = await Paydetail.search([['payment', '=', id]], {_client});
                if (lines.length > 0){
                    let remain = payment.amount;
                    for(let line of lines){
                        if (line.amount <= 0) continue;
                        if (line.order_id > 0){
                            await Order._increase_payment(_client, line.order_id, -line.amount);
                            //javascript rat ngu khi tru so thap phan.
                            //phai lam tron cho dung
                            remain = utils.round(remain - line.amount, 3);
                        }
                        if (line.sale_liability > 0){
                            await OrderLia._increase_payment(_client, line.sale_liability, -line.amount);
                        }
                    }
                    //cộng lại vào tk
                    remain -= payment.value;
                    if (remain > 0){
                        //tru vao so du tai khoan.
                        let unused = await this.unused(payment.customer, payment.owner, {_client});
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
                    }else if (remain < 0){
                        let p = await this.first([['customer', '=', payment.customer], ['owner', '=', payment.owner], ['id', '<>', payment.id]], {_client});
                        if (p){
                            await this._increase_value(_client, p.id, -remain);
                        }
                    }
                }
            }else{
                //Phiếu chi trả hàng.
                let lines = await Paydetail.search([['payment', '=', id]], {_client});
                if (lines.length > 0){
                    let remain = payment.amount;
                    for(let line of lines){
                        //Đúng ra chỉ lấy line.amount <  0 nhưng vì các phiếu thanh toán 
                        //từ module công nợ lại có line.amount > 0 nên phải bỏ qua.
                        //Đã sửa để line.amount < 0 nhưng các dữ liệu cũ vẫn sẽ còn.
                        //Có thể bật điều kiện sau 01.02.2026
                        if (line.order_id == 0 && line.sale_liability == 0 && line.amount != 0){
                            //có thể đây là thanh toán trả hàng.
                            let order_return = await OrderReturn.first([['code', '=', line.reference]]);
                            if (order_return){
                                let amount = Math.abs(line.amount);
                                if (order_return.paid < amount){
                                    throw new Error('E143 Không thể hủy phiếu');
                                }
                                await OrderReturn._write({
                                    id: order_return.id,
                                    paid: order_return.paid - amount,
                                }, {_client});
                                remain = utils.round(remain + amount, 3);
                            }
                        }
                    }
                    //remain should be 0.
                    if (remain != 0){
                        throw new Error('Không thể hủy phiếu thanh toán trả hàng này.');
                    }
                }
            }
            await super.write({id, deleted: true}, {_client});
            this.db.log(this.user.username, 'Hủy phiếu thanh toán ' + payment.code, 'lia.customer.payment.cancel', {code: payment.code}, payment.id)
            await _client.query('COMMIT');
        } catch (error) {
            await _client.query('ROLLBACK');
            throw error;
        } finally {
            _client.release();
        }
        return payment;
    }
    async unused(customer, owner, opts){
        return this.search([['customer', '=', customer], ['owner', '=', owner], ['value', '>', 0], ['deleted', '=', false]], opts);
    }

    /**
     * Tạo phiếu chi từ tiền tài khoản của Khách.
     * @param {*} args 
     * @returns 
     */
    async pay_out(args) {
        const Detail = this.db.getModel('lia.customer.payment_detail');
        let unused = await this.unused(args.customer, args.owner);
        let remain_balance = unused.reduce((prev, item) => { return prev + item.value}, 0);

        let balance_after = args.amount + remain_balance;
        if (balance_after < 0){
            throw new Error("Không thể chi nhiều hơn tài còn tài khoản");
        }
        //move all unsed balance to this payment notes.
        args.value = utils.round(balance_after, 3);
        args.deleted = false;

        if (isNaN(args.value) || args.value < 0){
            throw new Error('Invalid data. Please contact admin');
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
            let rs = await this.write(args, {_client, _code_postfix: "-PC"});
            //all previous unused balance to 0
            for(let payment of unused){
                let amount = utils.round(payment.value, 3);
                if (amount <= 0) continue;
                await this._increase_value(_client, payment.id, -amount);
                await Detail.write({
                    payment: payment.id,
                    amount,
                    reference: 'PTT #' + rs.id,
                    sale_liability: 0,
                    order_id: 0,
                    notes: 'Kết chuyển tài khoản',
                }, {_client});
            }
            await Detail.write({
                payment: rs.id, 
                amount: args.amount, 
                order_id: 0, 
                sale_liability: 0,
                reference: 'WITHDRAW',
                notes: 'Chi từ tài khoản'
            }, {_client});
            await _client.query("COMMIT");
            _client.emit('committed');
            await this.db.log(this.user.username, 'Lập phiếu chi', 'lia.customer.pay', args, rs.id);
            return rs;
        } catch (e) {
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }
    }

    async pay(args) {
        const Order = this.db.getModel('sale.order', this.context);
        const History = this.db.getModel('sale.order.history');
        const Detail = this.db.getModel('lia.customer.payment_detail');
        const OrderLia = this.db.getModel('sale.liability');

        args.orders = args.orders.filter(o => o.amount > 0 || o.remain == 0);
        if (args.orders.length > 0 && args.amount < 0){
            throw new Error('Không thể thu số nhỏ hơn 0');
        }
        let context = {};
        if (args.orders.length == 0){
            if (args.amount < 0){
                return this.pay_out(args);
            }else if (args.amount == 0){
                throw new Error('Không thể thu bằng 0');
            }
            context._code_postfix = "-PT";
        }

        let unused = await this.unused(args.customer, args.owner);
        let remain_balance = unused.reduce((prev, item) => { return prev + item.value}, 0);
        let total_used = args.orders.reduce((prev, item) => { return prev + item.amount}, 0);
        //Tự động tính lượng thu từ khách dựa trên số tiền nhập của từng dòng
        if (args.amount + remain_balance < total_used){
            args.amount = total_used - remain_balance;
        }
        //Điều chỉnh lại số tiền thanh toán cho từng đơn nếu vượt quá giá trị 
        //còn phải thu. Sau đó, cần tính lại giá trị total_use.
        //nếu có phát sinh thanh toán lớn hơn phải thu thì lượng còn lại sẽ được tự động
        //cộng vào tài khoản do công thức ở phía dưới.
        for(let o of args.orders){
            if (o.amount > o.remain){
                o.amount = o.remain;
            }
        }
        total_used = args.orders.reduce((prev, item) => { return prev + item.amount}, 0);

        if (isNaN(remain_balance)){
            remain_balance = 0;
            this.db.log(this.user.username, 'Remain balance NaN', 'lia.customer.payment', unused);
        }
        if (isNaN(total_used)){
            total_used = 0;
        }
        //move all unsed balance to this payment notes.
        args.value = utils.round(args.amount + remain_balance - total_used, 2);
        args.deleted = false;
        if (isNaN(args.value) || args.value < 0){
            throw new Error('Invalid data. Please contact admin');
        }

        let _client = await this.pool.connect();
        await _client.query("BEGIN");
        try {
            if (args.effective_date){
                if (moment(args.effective_date).diff(moment().endOf('date'), 'day') == 0){
                    args.effective_date = new Date();
                }else{
                    args.effective_date = moment(args.effective_date).endOf('date').toDate();
                }
            }else{
                args.effective_date = new Date();
            }
            context._client = _client;
            let rs = await this.write(args, context);
            //all previous unused balance to 0
            for(let payment of unused){
                let amount = utils.round(payment.value, 2);
                if (amount <= 0) continue;
                await this._increase_value(_client, payment.id, -amount);
                //Thêm _client ngày 19.2.2025
                await Detail.write({
                    payment: payment.id,
                    amount,
                    reference: 'PTT #' + rs.id,
                    notes: 'Kết chuyển tài khoản',
                    sale_liability: 0,
                    order_id: 0
                }, {_client});
            }
            let used = 0;
            for(let order of args.orders){
                let _order = await OrderLia.findById(order.id);
                //dam bao thanh toan cho dung khach hang.
                let sale_order = await Order.findById(_order.sale_order);
                if (sale_order.customer != args.customer){
                    throw new Error('Invalid customer payment');
                }
                if (sale_order.owner != args.owner){
                    throw new Error('Chủ hàng không hợp lệ');
                }
                if (_order.amount == 0){
                    if (order.amount != _order.amount){
                        throw new Error('Đơn hàng đã thay đổi giá trị thanh toán');
                    }
                    _order.status = 20;//da thanh toan
                    await OrderLia._write(_order);
                    //khong can log gi vi day la pcn khong dong.
                    continue;
                }
                if (_order.amount > _order.collected_amount){
                    await OrderLia._increase_payment(_client, _order.id, order.amount);
                    await Order._increase_payment(_client, _order.sale_order, order.amount);
                    used += order.amount;
                    await History.write({
                        order_id: _order.sale_order,
                        category: 'payment.confirm',
                        action: `Thanh toán từ phiếu thu ${args.code}: ${numeral(order.amount).format('0,0.00')}₫`,
                        who: this.user.username,
                        info: {amount: order.amount, payment: rs.id, notes: args.notes}
                    }, {_client});
                    await Detail.write({
                        payment: rs.id, 
                        amount: order.amount, 
                        order_id: _order.sale_order, 
                        sale_liability: _order.id,
                        reference: _order.code
                    }, {_client});
                }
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


    async search_orders(query, opts){
        const Order = this.db.getModel('sale.order', this.context);
        let statuses =  Order.prepaid_statuses();
        const sql = `SELECT 
            t1.code as sale_order_code, 
            t1.id as sale_order_id,
            t1.customer as sale_order_customer,
            t1.owner, 
            COALESCE(t2.amount, t1.total_receivable - t1.received) as amount,
            t2.id,
            t2.code,
            t2.effective_date,
            t2.collected_amount
        FROM sale_order t1 
        LEFT JOIN sale_liability t2 ON t1.id = t2.sale_order
        WHERE 
            t1.total_receivable > t1.received 
            AND (t1.status = ANY($2) OR (t2.effective_date IS NOT NULL AND t2.collected_amount < t2.amount))
            AND t1.code ILIKE $1
        LIMIT ${opts.limit || 25}`;
        const result = await this.pool.query({
            text: sql,
            values: [`%${opts.q}%`, statuses]
        });
        return result.rows;
    }


    /**
     * Thanh toán trước/đặt cọc
     * @param {*} args 
     */
    async pay_order(args){
        const Order = this.db.getModel('sale.order', this.context);
        const History = this.db.getModel('sale.order.history');
        const Detail = this.db.getModel('lia.customer.payment_detail');
        const OrderLia = this.db.getModel('sale.liability');

        args.amount = utils.round(args.amount, 2);
        if (args.amount <= 0){
            throw new Error('Đặt cọc phải lớn hơn 0');
        }
        let sale_order = await Order.findById(args.order_id);
        //cho phep dat coc nhieu hon don hang.
        if (sale_order._status.prepaid !== true){
            throw new Error('Không thể đặt cọc ở trạng thái ' + sale_order._status.text);
        }
        if (sale_order.payment_status == 80){
            throw new Error('Đơn hàng đã thanh toán');
        }
        args.value = 0;
        args.deleted = false;
        args.owner = sale_order.owner;
        args.customer = sale_order.customer;

        const liabilities = await OrderLia.search([['sale_order', '=', sale_order.id], ['status', '=', 10], ['effective_date', '<>', 'NULL']]);
        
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
            let rs = await this.write(args, {_client, _code_postfix: "-TT"});
            await Order._increase_payment(_client, sale_order.id, args.amount);
            await History.write({
                order_id: sale_order.id,
                category: 'payment.confirm',
                action: `Thanh toán trước bằng phiếu thu ${args.code}: ` + numeral(args.amount).format('0,0.00') + '₫',
                who: this.user.username,
                info: {amount: args.amount, payment: rs.id, notes: args.notes}
            }, {_client});

            //Thanh toan các phiếu công nợ nếu có.
            for(let lia of liabilities){
                if (args.amount <= 0){
                    break;
                }
                let a = Math.min(utils.round(lia.amount - lia.collected_amount, 3), args.amount);
                if (a > 0){
                    await OrderLia._increase_payment(_client, lia.id, a);
                    await Detail.write({
                        payment: rs.id, 
                        amount: a, 
                        order_id: sale_order.id, 
                        sale_liability: lia.id,
                        reference: sale_order.code
                    }, {_client});
                    args.amount -= a;
                }
            }
            //Vẫn để dòng này ở đây để còn biết
            await Detail.write({
                payment: rs.id, 
                amount: args.amount, 
                order_id: sale_order.id, 
                sale_liability: 0,
                notes: 'Trả trước',
                reference: sale_order.code
            }, {_client});
            await _client.query("COMMIT");
            _client.emit('committed');
            await this.db.log(this.user.username, 'Lập phiếu thu đặt cọc', 'lia.customer.pay', args, rs.id);
            return rs;
        } catch (e) {
            await _client.query("ROLLBACK");
            await this.db.log(this.user.username, 'Lỗi Lập phiếu thu đặt cọc', 'lia.customer.pay.error', {stack: e.stack, message: e.message}, args.order_id);
            throw e;
        } finally {
            _client.release();
        }
    }

    /**
     * Chuyển phần trả trước/đặt cọc thừa vào tiền tài khoản.
     * @param {number|object} args 
     */
    async pay_to_account(args, ctx={}){
        const Order = this.db.getModel('sale.order', this.context);
        const History = this.db.getModel('sale.order.history');
        const Detail = this.db.getModel('lia.customer.payment_detail');
        let sale_order = typeof args === 'number' ? await Order.findById(args) : args;
        if (sale_order.received <= 0){
            return sale_order;
        }
        //Khi hủy đơn thì total_receivable = 0;
        //Toàn bộ phần đã thu sẽ được trả lại.
        if (ctx.total_receivable){
            sale_order.total_receivable = ctx.total_receivable;
        }
        if (sale_order.received <= sale_order.total_receivable){
            throw new Error("Không có phần thừa để chuyển");
        }
        
        let amount = utils.round(sale_order.received - sale_order.total_receivable, 2);
        let payment_lines = await Detail.search([['order_id', '=', sale_order.id], ['sale_liability', '=', 0]]);

        let total = payment_lines.reduce((total, item) => { return total + item.amount}, 0);
        //amount and total should be equal.
        if (amount > total){
            throw new Error('Không thể trả lại nhiều hơn ' + total);
        }
        let _client = await this.pool.connect();
        await _client.query("BEGIN");
        try {
            await Order._increase_payment(_client, sale_order.id, -amount);
            await History.write({
                order_id: sale_order.id,
                category: 'payment.add-to-account',
                action: `Cộng tiền thừa vào tài khoản: ` + numeral(amount).format('0,0.00') + '₫',
                who: this.user.username,
                info: {amount: amount}
            }, {_client});
            //Chuyển phần tiền còn thừa lên tài khoản.
            for(let line of payment_lines){
                if (amount <= 0) break;
                if (line.amount > amount){
                    await this._increase_value(_client, line.payment, amount);
                    line.amount -= amount;
                    amount = 0;
                }else{
                    await this._increase_value(_client, line.payment, line.amount);
                    line.amount = 0;
                    amount -= line.amount;
                }
                await Detail.write(line, {_client});
            }
            await _client.query("COMMIT");
            _client.emit('committed');
            await this.db.log(this.user.username, 'Chuyền tiền thừa vào tài khoản', 'lia.customer.add-to-account', {}, sale_order.id);
            return sale_order;
        } catch (e) {
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }
    }

    /**
     * trả lại đặt cọc
     * @param {*} args 
     */
     async pay_order_back(args){
        const Order = this.db.getModel('sale.order', this.context);
        const History = this.db.getModel('sale.order.history');
        const Detail = this.db.getModel('lia.customer.payment_detail');
        args.amount = utils.round(args.amount, 2);
        if (isNaN(args.amount) || args.amount <= 0){
            throw new Error('Giá trị phải lớn hơn 0');
        }
        let sale_order = await Order.findById(args.order_id);
        if (args.amount > sale_order.received){
            throw new Error('Không thể trả lại nhiều hơn số đã thu');
        }
        let payment_lines = await Detail.search([['order_id', '=', args.order_id], ['sale_liability', '=', 0]]);
        let total = payment_lines.reduce((total, item) => { return total + item.amount}, 0);
        if (args.amount > total){
            throw new Error('Không thể trả lại nhiều hơn ' + total);
        }
        args.value = 0;
        args.deleted = false;
        args.owner = sale_order.owner;
        args.customer = sale_order.customer;
        args.amount = -args.amount;
        let _client = await this.pool.connect();
        let amount = Math.abs(args.amount);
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
            //set amount=0 de tranh no bi dung cho viec thanh toan.
            for(let line of payment_lines){
                if (amount <= 0) break;
                if (line.amount > amount){
                    line.amount -= amount;
                    amount = 0;
                }else{
                    line.amount = 0;
                    amount -= line.amount;
                }
                await Detail.write(line, {_client});
            }
            await Order._increase_payment(_client, sale_order.id, args.amount);
            await History.write({
                order_id: sale_order.id,
                category: 'payment.confirm.payback',
                action: `Trả lại tiền đặt cọc ${args.code}: ` + numeral(Math.abs(args.amount)).format('0,0.00') + '₫',
                who: this.user.username,
                info: {amount: args.amount, payment: rs.id, notes: args.notes}
            }, {_client});
            await Detail.write({
                payment: rs.id, 
                amount: Math.abs(args.amount), 
                order_id: sale_order.id, 
                sale_liability: -1,
                reference: sale_order.code
            }, {_client});
            await _client.query("COMMIT");
            _client.emit('committed');
            await this.db.log(this.user.username, 'Lập phiếu trả tiền đặt cọc', 'lia.customer.payback', args, rs.id);
            return rs;
        } catch (e) {
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }
    }

    async pay_return(args) {
        const Detail = this.db.getModel('lia.customer.payment_detail');
        const OrderReturn = this.db.getModel('sale.order.return', this.context);
        args.amount = utils.round(args.amount, 2);
        if (args.amount < 0){
            throw new Error('Không thể thanh toán số nhỏ hơn 0');
        }
        let _client = await this.pool.connect();
        args.orders = args.orders.filter(o => o.amount > 0);
        if (args.orders.length < 1){
            throw new Error('Hãy chọn ít nhất một phiếu để thanh toán');
        }
        await _client.query("BEGIN");
        try {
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
                let _order = await OrderReturn.findById(order.id, {includes: ['order_id'], fields: ['*', 'order_id.customer', 'order_id.owner']});
                if (_order.order_id_customer != args.customer){
                    throw new Error('Invalid customer payment');
                }
                if (_order.order_id_owner != args.owner){
                    throw new Error('Chủ hàng không hợp lệ');
                }
                if (order.amount <= (_order.amount - _order.paid)){
                    await OrderReturn._write({
                        id: order.id,
                        paid: _order.paid + order.amount
                    }, {_client});
                    used += order.amount;
                    await Detail.write({
                        payment: rs.id, 
                        amount: -order.amount, 
                        order_id: 0, //day la phieu tra hang chu khong phai don hang.
                        sale_liability: 0,
                        reference: _order.code
                    }, {_client});
                }else{
                    throw new Error("Không thể thanh toán lớn hơn " + (_order.amount - _order.paid));
                }
            }
            //update value for this payment.
            await this.write({
                id: rs.id, amount: -used,
            }, {_client});
            await _client.query("COMMIT");
            _client.emit('committed');
            await this.db.log(this.user.username, 'Lập phiếu chi', 'lia.customer.pay_return', args, rs.id);
            return rs;
        } catch (e) {
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }
    }

    importable_fields(){
        return [
            {field: 'id', required: false, label: "ID"},
            {field: 'customer', required: true, label: "ID Khách hàng"},
            {field: 'customer_code', required: true, label: "Mã khách hàng"},
            {field: 'amount', required: true, label: "Giá trị"},
            {field: 'pcn', required: true, label: "Mã phiếu công nợ"},
            {field: 'payment_method', required: false, label: "Phương thức thanh toán: 1-Chuyển khoản, UNC, 2-Tiền mặt, 3-Séc"},
            {field: 'notes', required: false, label: "Ghi chú"},
            {field: 'effective_date', required: false, label: "Ngày chứng từ"},
            {field: 'owner', required: false, label: "Chủ hàng"},
            {field: 'bank_account', required: false, label: "ID Tài khoản Ngân Hàng."},
            {field: 'bank_ft', required: false, label: "Số FT"},
        ]
    }
    async _import(args){
        if (args.amount <= 0){
            return {};
        }
        const OrderLia = this.db.getModel('sale.liability');
        const Customer = this.db.getModel('wh.customer');
        const SaleOrder = this.db.getModel('sale.order');
        let data = Object.assign({
            payment_method: 1,
        }, args, {deleted: false});

        if (args.customer_code){
            const cust = await Customer.findOne([['code', '=', args.customer_code.trim()]]);
            data.customer = cust.id;
        }
        
        if (args.pcn){
            const lia = await OrderLia.findOne([['code', '=', args.pcn.trim()]]);
            const order = await SaleOrder.findById(lia.sale_order);
            if (data.customer != order.customer){
                throw new Error('Thông tin khách hàng không khớp: ' + args.customer_code);
            }
            if (args.owner && lia.owner != args.owner){
                throw new Error('Sai thông tin chủ hàng');
            }
            data.owner = lia.owner;
            data.orders = [
                {id: lia.id, amount: args.amount, remain: lia.amount - lia.collected_amount}
            ]
        }
        return this.pay(data);
    }
}

module.exports = LiaFundTransfer;