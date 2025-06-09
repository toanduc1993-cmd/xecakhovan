const core = require('template-core');
const {DATATYPES, Model} = core.models;
const utils = core.utils;
const auth = require('../auth');
const required = true;

const status = {
    UNPAID: 10,
    PAID: 20,
    CANCELED: 90,
    _properties: {
        10: { text: 'Chưa thanh toán', update: true},
        20: { text: 'Đã thanh toán', update: true},
        90: { text: 'Hủy'},
    }
}
const status_flow = [
    {from: status.UNPAID, to: status.PAID, perm: auth.LIA_PAID},
    {from: status.UNPAID, to: status.CANCELED, perm: auth.LIA_CANCEL},
    {from: status.PAID, to: status.CANCELED, perm: auth.LIA_CANCEL},
]

class SaleLiability extends Model {
    constructor(db){
        super("sale_liability", {
            id: {pk: true, datatype: DATATYPES.SERIAL, label: "ID"},
            code: {datatype: DATATYPES.SHORT_STRING, required, label: "Mã"},
            amount: {datatype: DATATYPES.FLOAT, required, label: "Giá trị"},
            collected_amount: {datatype: DATATYPES.FLOAT, required, label: "Đã trả", default: 0},
            status: {datatype: DATATYPES.SMALLINT, required, label: "Trạng thái"},
            notes: {datatype: DATATYPES.TEXT, label: "Ghi chú"},
            effective_date: {datatype: DATATYPES.TIMESTAMPTZ, label: "Ngày chứng từ"},
            first_deliver_time: {datatype: DATATYPES.TIMESTAMPTZ, label: "Ngày giao hàng đầu tiên"},
            sale_order: {datatype: DATATYPES.INTEGER, required, label: 'Đơn hàng', relationship: {model: 'sale.order', ondelete: "CASCADE", label: 'code'}},
            inventory: {datatype: DATATYPES.INTEGER, required, label: 'Phiếu xuất/nhập', relationship: {model: 'wh.inventory', ondelete: "CASCADE", label: 'code'}},
            owner: {datatype: DATATYPES.INTEGER, required, label: 'Chủ hàng', relationship: {model: 'wh.storer'}},
        }, db);
    }

    permissions(){
        return {
            read: auth.LIA_VIEW,
            write: auth.LIA_UPDATE
        }
    }

    statuses(){
        return Object.keys(status._properties).map(s => {
            return {
                id: s, text: status._properties[s].text
            }
        })
    }

    /**
     * Dùng tiền đã đặt cọc để thanh toán cho 1 phiếu công nợ
     * @param {*} lia 
     * @returns 
     */
    async pay_from_prepaid(lia){
        this.log.info({id: lia.id, code: lia.code}, 'pay_from_prepaid');
        const Payment = this.db.getModel('lia.customer.payment_detail', this.context); 
        const Order = this.db.getModel('sale.order', this.context);
        let lia_amount = lia.amount - lia.collected_amount;
        const order = await Order.findById(lia.sale_order);
        let prepaid = await Payment.get_prepaid(order.id);
        let _client = await this.pool.connect();
        try {
            await _client.query("BEGIN");
            for(let p of prepaid){
                if (lia_amount < p.amount){
                    await this._increase_payment(_client, lia.id, lia_amount);
                    await Payment.write({id: p.id, amount: p.amount - lia_amount}, {_client});
                    await Payment.write({
                        order_id: order.id,
                        sale_liability: lia.id,
                        amount: lia_amount,
                        reference: order.code,
                        payment: p.payment,
                        notes: 'Thanh toán từ còn tài khoản',
                    }, {_client});
                    break;
                }else{
                    await this._increase_payment(_client, lia.id, p.amount);
                    await Payment.write({id: p.id, sale_liability: lia.id}, {_client});
                    lia_amount -= p.amount;
                    if (lia_amount <= 0){
                        break;
                    }
                }
            }
            await _client.query("COMMIT");  
        } catch (error) {
            await _client.query("ROLLBACK");  
        }
        _client.release();
        return lia;
    }
    
    async count_created(order){
        let sql = `SELECT line.id, COALESCE(SUM(lia.quantity), 0) as quantity, line.quantity as qty_max
        FROM sale_order_line line
        LEFT JOIN sale_liability_line lia ON line.id = lia.order_line_id
        WHERE line.order_id=$1
        GROUP BY line.id`;
        let rs = await this.pool.query({
            text: sql,
            values: [order]
        })
        return rs.rows;
    }

    _calc_cost(lines){
        let c = lines.reduce((prev, cur) => {
            cur.vat = utils.round(cur.vat, 2);
            if (cur.discount_rate > 0){
                //Đối với KM thì phải làm tròn đến 3 chữ số
                //để đảm bảo số khớp
                //lâu rồi nên quên trường hợp cụ thể.
                cur.discount = utils.round(cur.discount_rate * cur.price / 100, 3);
            }
            return prev + utils.round((cur.price - cur.discount) * cur.quantity * (1 + cur.vat / 100), 2);
        }, 0);
        return utils.round(c, 2);
    }

    /**
     * Increase collected amount, update status if needed.
     * @param {*} client 
     * @param {*} id 
     * @param {*} amount 
     * @returns 
     */
    async _increase_payment(client, id, amount){
        amount = utils.round(amount, 2);
        let rs = await client.query({
            text: `UPDATE ${this.tableName} SET collected_amount=ROUND(collected_amount::numeric + $2, 3) WHERE id=$1 RETURNING collected_amount, amount`,
            values: [id, amount]
        })
        let row = rs.rows[0];
        //cho pheps thanh toan nhieu hon
        if (row.collected_amount >= row.amount){
            await this._write({id, status: status.PAID}, {_client: client});
        }
        if (row.collected_amount < 0){
            throw new Error('Số đã thu nhỏ hơn 0');
        }
        if (amount < 0 && row.collected_amount < row.amount){
            await this._write({id, status: status.UNPAID}, {_client: client});
        }
        return rs.rows[0];
    }

    /**
     * Thay đổi giá trị của phiếu công nợ.
     * Dùng cho trường hợp trả hàng thì giá trị công nợ giảm xuống.
     * @param {*} client 
     * @param {*} id 
     * @param {*} amount 
     * @returns 
     */
    async _increase_amount(client, id, amount){
        amount = utils.round(amount, 2);
        let rs = await client.query({
            text: `UPDATE ${this.tableName} SET amount=ROUND(amount::numeric + $2, 3) WHERE id=$1 RETURNING collected_amount, amount`,
            values: [id, amount]
        })
        let row = rs.rows[0];
        //cho pheps thanh toan nhieu hon
        if (row.collected_amount >= row.amount){
            await this._write({id, status: status.PAID}, {_client: client});
        }
        if (row.collected_amount < 0){
            throw new Error('Số đã thu nhỏ hơn 0');
        }
        if (amount < 0 && row.collected_amount < row.amount){
            await this._write({id, status: status.UNPAID}, {_client: client});
        }
        return rs.rows[0];
    }

    validate(data, insert){
        if (data.amount < 0){
            throw new Error('Không thể tạo phiếu công nợ âm');
        }
        return super.validate(data, insert);
    }
    async write(data, options){
        const Line = this.db.getModel('sale.liability.line', this.context);
        const Sequence = this.db.getModel('res.sequence', this.context);
        const StorerUser = this.db.getModel('wh.storer.user', this.context);

        let lines = data.lines.filter(l => l.quantity > 0);
        let current_lines = [];
        
        if (data.id){
            let order = await this.findById(data.id);
            let _status = status._properties[order.status];
            if (_status.update !== true){
                throw new Error('Không được cập nhật ở trạng thái ' + _status.text);
            }
            current_lines = await Line.search([['liability', '=', data.id]], {});
            delete data.code;
            delete data.status;
        }else{
            data.code = await Sequence.gen('sale.liability', data);
            data.collected_amount = 0;
            data.amount = 0;
            data.status = status.UNPAID;
        }
        //
        if (!(await StorerUser.has_access(data.owner))){
            throw new Error('E001: Bạn không có quyền thực hiện với chủ hàng này');
        }
        //before discount
        data.amount = this._calc_cost(lines);
        if (data.amount == 0){
            data.status = status.PAID;
        }

        //prepare lines
        let unchanged_ids = lines.filter(l => l.id).map(l => l.id);
        let should_removed = new Set(current_lines.map(l => l.id).filter(l => {
            return !unchanged_ids.includes(l);
        }));
        should_removed = Array.from(should_removed);
        let new_lines = lines.filter(l => l.quantity > 0);
        
        if (options && options._client){
            let lines_changed = false;
            let _client = options._client;
            let order = await super.write(data, {_client});
            for(let line of should_removed){
                await Line.remove([['id', '=', line]], {_client});
            }
            for(let line of new_lines){
                line.liability = order.id;
                line.owner = data.owner;
                let rs = await Line.write(line, {_client});
                if (rs.meta.row_count > 0){
                    lines_changed = true;
                }
            }
            if (order.meta.row_count > 0 || lines_changed){
                //username, action, category, info, objectid
                this.db.log(this.user.username, order.meta.is_update ? 'cập nhật' : 'tạo phiếu', 'sale.liability', data, order.id);
            }
            return order;
        }else{
            let _client = await this.pool.connect();
            try{
                let lines_changed = false;
                //start transaction
                await _client.query("BEGIN");
                let order = await super.write(data, {_client});
                for(let line of should_removed){
                    await Line.remove([['id', '=', line]], {_client});
                }
                for(let line of new_lines){
                    line.liability = order.id;
                    line.owner = data.owner;
                    let rs = await Line.write(line, {_client});
                    if (rs.meta.row_count > 0){
                        lines_changed = true;
                    }
                }
                await _client.query("COMMIT");
                _client.emit('committed');
                if (order.meta.row_count > 0 || lines_changed){
                    //username, action, category, info, objectid
                    this.db.log(this.user.username, order.meta.is_update ? 'cập nhật' : 'tạo phiếu', 'sale.liability', data, order.id);
                }
                return order;
            }catch(e){
                await _client.query("ROLLBACK");
                throw e;
            } finally {
                _client.release();
            }
        }
    }

    async search(domains, opts){
        let rs = await super.search(domains, opts);
        for(let r of rs){
            r._status = status._properties[r.status] || {};
        }
        return rs;
    }
}

module.exports = SaleLiability;