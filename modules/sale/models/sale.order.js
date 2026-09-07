const core = require('template-core'), 
    crypto = require('crypto'),
    numeral = require('numeral');
const { moneyToText } = require('template-core/lib/utils');
const {DATATYPES, Model} = core.models;
const utils = core.utils;
const {gen_vietqr} = require('../utils');
const {
    applyFilters
} = core.hooks;

const auth = require('../auth');
const { INVOICE_STATUS } = require('./sale.common');
const { SALE_PRICE_UPDATE_PRICE, SALE_PRICE_OPT_EXCLUSIVE, PROMO_STATUS } = require('./const');
const { findTransition, TRANSITIONS: status_flow } = require('../lib/order-state-machine');
const { normalizeLineMoney, assertFiniteTotals, assertNonZeroTotal } = require('../lib/order_totals');
const { assertCustomerActive } = require('../lib/customer_active');
const required = true;
const DISCOUNT_PRECISION = 3;
const status = {
    DRAFT: 1,
    NEED_PURCHASE: 10,
    CONFIRMED: 20,
    APPROVED: 30,
    SPLITTED: 31,
    REQUESTED: 32,
    ISSUED_PARTLY: 40,
    ISSUED: 50,
    SHIP_STARTED: 60,
    SHIP_COMPLETED: 61,
    SHIP_RETURNED: 62,
    SHIP_PARTLY: 63,
    SHIP_FAILED: 64,
    COMPLETED: 80,
    CANCELED: 90,
    _properties: {
        1:  { text: 'Mới', update: true, split: true, prepaid: true},
        10: { text: 'Cần gom hàng', payment: true, prepaid: true},
        20: { text: 'Đã xác nhận', update: true, split: true, prepaid: true},
        30: { text: 'Đã duyệt', payment: true, prepaid: true},
        31: { text: 'Đã tách', payment: true, prepaid: true},
        /**
         * Đã yêu cầu xk thì không được đặt cọc, vì khi tạo ycxk thì sẽ lấy tiền
         * đã đặt cọc để trừ công nợ.
         * 
         * 20.02.2025 Cho phép đặt cọc vì thêm chức năng thanh toán ở trạng thái bất kỳ.
         */
        32: { text: 'Đã yêu cầu XK', payment: true, prepaid: true},
        40: { text: 'Đã xuất một phần', payment: true, can_return: true, prepaid: true},
        50: { text: 'Đã xuất kho', payment: true, can_return: true},
        60: { text: 'Đang giao', payment: true, can_return: true},
        61: { text: 'Đã giao', payment: true, can_return: true},
        62: { text: 'Bị trả lại', payment: true},
        63: { text: 'Đã giao một phần', payment: true, can_return: true},
        64: { text: 'Giao không thành công', payment: true, can_return: true},
        80: { text: 'Hoàn thành', payment: true, can_return: true},
        90: { text: 'Hủy'},
    }
}

const payment_status = {
    AWAIT: 1,
    PARTIALLY_PAID: 20,
    COMPLETED: 80,
    _properties: {
        1: {text: 'Chưa thanh toán'},
        20: {text: 'Đã thanh toán 1 phần'},
        80: {text: 'Đã thanh toán'},
    }
}
const payment_method = {
    COD: 1,
    TRANSFER: 2,
    DEBT: 3,
    TRANSFER_AFTER: 4,
    OTHER: 5,
    _properties: {
        1: {text: 'COD - Thu tiền khi giao hàng'},
        2: {text: 'Chuyển khoản trước'},
        4: {text: 'Chuyển khoản sau khi giao hàng'},
        3: {text: 'Công nợ'},
        5: {text: 'Khác'},
    }
}

class SaleOrder extends Model {
    constructor(db){
        super("sale_order", {
            id: {pk: true, datatype: 'serial', label: 'ID'},
            customer: {datatype: DATATYPES.INTEGER, required, label: 'Khách hàng', relationship: {model: 'wh.customer'}},
            status: {datatype: DATATYPES.SMALLINT, required, label: 'Trạng thái', default: 1},
            payment_method: {datatype: DATATYPES.SMALLINT, required, label: 'Phương thức thanh toán'},
            payment_status: {datatype: DATATYPES.SMALLINT, required, label: 'Trạng thái thanh toán', default: 1},
            discount: {datatype: DATATYPES.FLOAT, label: 'Khuyến mãi', default: 0},
            discount_rate: {datatype: DATATYPES.PERCENT, label: 'Khuyến mãi (%)', default: 0},

            billing_name: {datatype: DATATYPES.STRING, label: 'Tên xuất hóa đơn'},
            billing_address: {datatype: DATATYPES.INTEGER, label: 'Địa chỉ hóa đơn', relationship: {model: 'res.address'}},
            billing_notes: {datatype: DATATYPES.STRING_LONG, label: 'Ghi chú hóa đơn'},
            invoice_issued: {datatype: DATATYPES.BOOLEAN, label: 'Đã xuất hóa đơn', required, default: false},
            invoice_required: {datatype: DATATYPES.BOOLEAN, label: 'Cần hóa đơn', required, default: false},
            
            shipping_name: {datatype: DATATYPES.STRING, label: 'Tên người nhận'},
            shipping_address: {datatype: DATATYPES.INTEGER, label: 'Địa chỉ nhận', relationship: {model: 'res.address'}},
            shipping_notes: {datatype: DATATYPES.STRING_LONG, label: 'Ghi chú giao hàng'},
            shipping_mobile: {datatype: DATATYPES.STRING, label: 'SĐT người nhận', required, default: '0'},
            shipping_carrier: {datatype: DATATYPES.INTEGER, label:'Đơn vị vận chuyển', relationship: {model: 'tp.carrier'}},
            // A4 (đợt 2 DMS): SNAPSHOT "Địa chỉ giao hàng" (text tự do) từ hồ sơ đi tuyến
            // rt_customer_ext.delivery_address lúc TẠO đơn — KH đổi địa chỉ sau không làm sai đơn cũ.
            // Khác shipping_address (FK res.address = địa chỉ hành chính KH). Migration 1791000000002.
            delivery_address: {datatype: DATATYPES.STRING_LONG, label: 'Địa chỉ giao hàng (ghi chú)'},

            code: {datatype: DATATYPES.SHORT_STRING, required, label: 'Mã đơn hàng', unique: true},
            sale_price: {datatype: DATATYPES.INTEGER, relationship: {model: 'sale.price'}, required, label: "Bảng giá"},
            created_by: {datatype: DATATYPES.STRING, required, label: 'Người tạo'},
            expected_delivery: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Giao hàng dự kiến'},
            planned_time: {datatype: DATATYPES.STRING, label: 'Thời gian giao'},
            support: {datatype: DATATYPES.INTEGER, label: 'Phụ trách', relationship: {model: 'res.party'}},
            owner: {datatype: DATATYPES.INTEGER, required, label: 'Chủ hàng', relationship: {model: 'wh.storer'}},
            notes: {datatype: DATATYPES.STRING_LONG, label: 'Ghi chú'},
            total_cost: {datatype: DATATYPES.FLOAT, label: 'Giá trị', default: 0, required},
            total_receivable: {datatype: DATATYPES.FLOAT, label: 'Phải thu', default: 0, required},
            received: {datatype: DATATYPES.FLOAT, label: 'Đã thu', default: 0},
            cod_amount: {datatype: DATATYPES.FLOAT, label: 'Giá trị COD', default: 0},
            promotion_status: {datatype: DATATYPES.INTEGER, label: 'TTKM', default: 0},
            meta: {datatype: DATATYPES.JSON, label: "Meta"},
            external_id: {datatype: DATATYPES.STRING, label: "External ID"},
        }, db);
        this.STATUS = status;
        this.fields.status.options = this.statuses();
        this.fields.payment_status.options = this.payment_statuses();
        this.fields.payment_method.options = this.payment_methods();
        this._query_search_fields = ['code'];
    }

    permissions(){
        return {
            read: auth.VIEW_ORDER.id,
            write: auth.CREATE_ORDER.id,
            delete: auth.DELETE_ORDER.id,
            set_status: true, //trang thai se duoc check cu the sau
            payment_complete: auth.ORDER_CONFIRM_PAYMENT.id,
            check_availability: auth.VIEW_ORDER.id,
            availability_details: auth.VIEW_ORDER.id,
            create_request: auth.CREATE_REQUEST.id,
            pre_create_request: auth.CREATE_REQUEST.id,
            split: auth.SPLIT.id,
            prepare_misa: auth.VIEW_ORDER.id,
            update_receivables: auth.CREATE_ORDER.id,
            get_unissued_lines: auth.VIEW_ORDER.id,
            cancel_request: auth.CANCEL_REQUEST.id,
            modify: auth.CANCEL_REQUEST.id,
            statuses: true,
            payment_statuses: true,
            mark_invoice_issued: auth.ORDER_ISSUE_INVOICE.id,
            issue_types: true,
            issue_invoice: auth.ORDER_ISSUE_INVOICE,
        }
    }
    static STATUS = status;
    static PROMOTION_MANUAL = 3;
    statuses(){
        return Object.keys(status._properties).map(s => {
            return {
                id: s, text: status._properties[s].text
            }
        })
    }
    prepaid_statuses(){
        return Object.keys(status._properties).filter(s => status._properties[s].prepaid == true).map(s => parseInt(s));
    }

    async issue_types(){
        const Enum = this.db.getModel('res.enum');
        const enums = await Enum.search([
            ['category', '=', 'sale.issue-types'], 
            ['module', 'FLAT_ARRAY_CONTAINS', 'sale'],
        ]);
        return enums.map(e => {
            return {
                id: parseInt(e.evalue),
                text: e.name,
            }
        }).sort((a, b) => a.id - b.id);
        // const {ISSUES_TYPES} = require('./sale.common');
        // return Object.values(ISSUES_TYPES._properties).filter(i => i.id != 1);
    }

    payment_methods(){
        return Object.keys(payment_method._properties).map(s => {
            return {
                id: s, text: payment_method._properties[s].text
            }
        })
    }

    payment_statuses(){
        return Object.keys(payment_status._properties).map(s => {
            return {
                id: s, text: payment_status._properties[s].text
            }
        })
    }

    async availability_details(order_id, owner, product_id){
        const Line = this.db.getModel('sale.order.line');
        const Inventory = this.db.getModel('wh.inventory');
        const WhLine = this.db.getModel('wh.inventory.line');
        let pending_orders = await Line._search([
            ['order_id', '<>', order_id], 
            ['product', '=', product_id],
            ['o.status', '>', 1],
            ['o.status', '<=', status.ISSUED_PARTLY], //lay ca nhung don da xuat mot phan roi se tru di so thuc xuat
            ['o.status', '<>', 31], //khong lay don hang da bi tach
        ], {
            joins: [
                {to: 'sale.order', by: 'order_id', as: 'o'},
                {to: 'wh.storer', by: 'o.owner', as: 's'}
            ],
            orderBy: false,
        }, {select: 'sale_order_line.id as line_id, o.code, o.id, o.owner, s.name as owner_name, qty_base, COALESCE(issued, 0) as issued'});
        
        for(let line of pending_orders){
            let issued = await WhLine._search([['order_line_id', '=', line.line_id], ['inventory.operation', '=', 2], ['status', 'IN', [2,3]]], {
                orderBy: false,
                includes: ['inventory']
            }, {
                select: 'SUM(qty_base) as qty_base'
            });
            line.issued = issued[0].qty_base || 0;
        }

        let instock_data = await Inventory.instock_by_warehouse(product_id);
        return {
            pending_detail: pending_orders.filter(p => p.qty_base > p.issued),
            instock_data,
        }
    }
    async check_availability(order_id, owner, product_ids, opts={}){
        let rs = {};
        /**
         * Trong trường hợp cần chặn đặt hàng nếu có hàng đang chờ thì sử dụng count_former_pending = true.
         * chiến lược như sau:
         * 1. tạo đơn như bình thường => trạng thái mới
         * 2. gọi hàm này để check tồn + pending nhưng chỉ lấy pending của những đơn tạo trước nó
         * 3. đủ thì chuyển trạng thái đơn. nếu không đủ thì hủy hoặc xóa đơn.
         */
        const order_id_cmp = opts.count_former_pending === true ? "<" : "<>";
        const sql = `SELECT 
        l.product, SUM(l.qty_base) AS qty_base, ARRAY_AGG(l.id) as ids
        FROM sale_order_line AS l
        LEFT JOIN sale_order AS o ON l.order_id = o.id
        WHERE l.order_id ${order_id_cmp} $1 AND l.product = ANY($2) AND o.status > 1 AND o.status <> 31 AND o.status <= $3
        AND o.owner = $4
        GROUP BY l.product`;

        let pendings = await this.pool.query({
            text: sql,
            values: [order_id, product_ids, status.ISSUED_PARTLY, owner]
        });
        let line_ids = [];
        for(let row of pendings.rows){
            line_ids = line_ids.concat(row.ids);
        }
        let issued = await this.pool.query({
            text: `SELECT t0.product, SUM(qty_base) as qty_base FROM wh_inventory_line t0
           JOIN wh_inventory t1 ON t0.inventory = t1.id AND t1.operation = 2
           WHERE t1.owner = $1 AND t0.status IN (2,3) AND t0.product = ANY($2) and t0.order_line_id = ANY($3)
           GROUP BY t0.product`,
           values: [owner, product_ids, line_ids]
        });
        const sql_instock = `SELECT i.product, SUM(i.qty_instock) as quantity 
        FROM wh_inventory_line i
        WHERE i.qty_instock > 0 AND i.product = ANY($1) AND i.owner = $2
        GROUP BY i.product`
        let instock = await this.pool.query({
            text: sql_instock,
            values: [product_ids, owner]
        });
        
        for(let p of pendings.rows){
            let issue = issued.rows.find(i => i.product == p.product);
            rs[p.product] = {
                pending: p.qty_base - (issue ? issue.qty_base : 0),
                instock: 0,
                pending_detail: null,
                instock_data: null,
            }
        }
        for(let i of instock.rows){
            if (rs[i.product]){
                rs[i.product].instock = i.quantity;
            }else{
                rs[i.product] = {
                    pending: 0,
                    instock: i.quantity,
                    pending_detail: null,
                    instock_data: null
                }
            }
        }
        for(let p of product_ids){
            if (!rs[p]){
                rs[p] = {
                    pending: 0,
                    instock: 0,
                    pending_detail: null,
                    instock_data: null
                }
            }
        }
        rs = await applyFilters('sale.order_check_avaiability', rs, this, order_id, owner, product_ids, opts);
        return rs;
    }

    async mark_invoice_issued(id){
        return this._write({id, invoice_issued: true});
    }

    async _increase_payment(client, id, amount){
        amount = utils.round(amount, 2);
        let rs = await client.query({
            text: `UPDATE sale_order SET received=ROUND(received::numeric+$2, 3) WHERE id=$1 RETURNING received, total_receivable`,
            values: [id, amount]
        })
        let r = rs.rows[0];
        core.current_app.logger.info({id, amount, result: r}, "increase sale.order payment");
        //Cho phép thanh toán nhiều hơn giá trị đơn hàng.
        if (r.received < 0){
            throw new Error('Không thể thanh toán âm');
        }else if (r.received >= r.total_receivable){
            await this._write({id, payment_status: payment_status.COMPLETED}, {_client: client});
        }else if (r.received > 0){
            await this._write({id, payment_status: payment_status.PARTIALLY_PAID}, {_client: client});
        }else{
            await this._write({id, payment_status: payment_status.AWAIT}, {_client: client});
        }
        return rs.rows[0];
    }

    async _increase_receivable(client, id, amount){
        amount = utils.round(amount, 2);
        let rs = await client.query({
            text: `UPDATE sale_order SET total_receivable=ROUND(total_receivable::numeric+$2, 3) WHERE id=$1 RETURNING received, total_receivable`,
            values: [id, amount]
        })
        let r = rs.rows[0];
        if (r.total_receivable < 0){
            throw new Error('Giá trị thay đổi không hợp lệ (E239');
        }else if (r.received > r.total_receivable){
            throw new Error('Giá trị thay đổi không hợp lệ');
        }else if (r.received == r.total_receivable){
            await this._write({id, payment_status: payment_status.COMPLETED}, {_client: client});
        }else if (r.received > 0){
            await this._write({id, payment_status: payment_status.PARTIALLY_PAID}, {_client: client});
        }
        return rs.rows[0];
    }

    async payment_complete(id, args){
        throw new Error("Hãy dùng tính năng thanh toán công nợ.");
        const {amount, notes} = args;
        if (amount && amount > 0){
            let order = await this.findById(id);
            let s = status._properties[order.status];
            if (s.payment !== true){
                throw new Error('Không thể xác nhận thanh toán ở trạng thái này');
            }
        }

        let _client = await this.pool.connect();
        try{
            let next_status = payment_status.COMPLETED;
            await _client.query("BEGIN");
            if (amount && amount > 0){
                let r = await this._increase_payment(_client, id, amount);
                if (r.received < r.total_receivable){
                    next_status = payment_status.PARTIALLY_PAID;
                }
            }
            let rs = await super.write({id, payment_status: next_status}, {_client});
            const History = this.db.getModel('sale.order.history');
            await History.write({
                order_id: id,
                category: 'payment.confirm',
                action: 'Xác nhận thanh toán: ' + numeral(amount).format('0,0.00') + '₫',
                who: this.user.username,
                info: {amount, notes}
            }, {_client});
            await _client.query("COMMIT");
            _client.emit('committed');
            await this.db.log(this.user.username, 'Xác nhận thanh toán', 'sale.order.payment', {id, amount, notes}, id);
            return rs;
        }catch (e) {
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }
    }

    flow(order, target){
        return status_flow.find(s => s.from == order.status && s.to == target);
    }

    /**
     * Tự động cập nhật trạng thái đơn hàng
     * @param {int} id 
     * @param {int} target 
     * @returns 
     */
    async _might_set_status(id, target, reason){
        let order = await this.findById(id);
        //this status checking is not 100% guaranted correct because of race condition.
        let flow = findTransition(order.status, target);
        if (flow) {
            let _client = await this.pool.connect();
            try{
                await _client.query("BEGIN");
                if (!order.meta){
                    order.meta = {};
                }
                order.meta['status_date_' + target] = new Date();
                let rs = await super._write({
                    id,
                    status: target,
                    meta: order.meta,
                }, {_client}, {no_db_log: true});
                const History = this.db.getModel('sale.order.history');
                await History.write({
                    order_id: id,
                    category: 'update-status',
                    action: '[Tự động] ' + status._properties[target].text,
                    who: 'system',
                    info: {from: order.status, to: target}
                }, {_client});
                await _client.query("COMMIT");
                _client.emit('committed');
                await this.db.log('system', reason, 'sale.order.update', {id, from: order.status, to: target}, id);

                if ((target == status.ISSUED) && order.received > order.total_receivable){
                    //Cộng tiền thừa vào tài khoản nếu có.
                    //Model sale.order yêu cần phần quyền để lấy đơn theo chủ hàng.
                    const Payment = this.db.getModel('lia.customer.payment', {user: {admin: true, username: 'system'}});
                    await Payment.pay_to_account(order);
                }
                return rs;
            }catch (e) {
                await _client.query("ROLLBACK");
                throw e;
            } finally {
                _client.release();
            }
        }else{
            return false;
        }
    }

    async _set_child_status(id){
        const Parent = this.db.getModel('sale.order.parent');
        let children = await Parent.search([['parent', '=', id]]);
        for(let child of children){
            let rs = await this._might_set_status(child.id, status.APPROVED, 'duyet theo don goc')
            if (!rs){
                throw new Error('Duyệt không thành công');
            }
        }
        return true;
    }

    async set_status(id, target){
        let order = await this.findById(id);
        //this status checking is not 100% guaranted correct because of race condition.
        let flow = findTransition(order.status, target);
        if (flow) {
            if (!this._user_can(flow.perm)){
                throw new Error('Bạn không được phép thực hiện');
            }
            const Line = this.db.getModel('sale.order.line');
            if (target == status.CONFIRMED || target == status.APPROVED) {
                let line = await Line.first([
                    ['order_id', '=', id], ['product.salable', '=', false]], {
                    includes: ['product'],
                    fields: ['*', 'product.name', 'product.code']
                });
                if (line){
                    throw new Error(`Sản phẩm ${line.product_code} ${line.product_name} không được phép bán`);
                }
            }
            
            if (target == status.APPROVED){
                if (order.status == status.SPLITTED){
                    return this._set_child_status(order.id);
                }
                let line_count = await Line.count([['order_id', '=', id]]);
                if (line_count <= 0){
                    throw new Error('Đơn phải có ít nhất 1 sản phẩm');
                }
            }
            if (
                ((target == status.COMPLETED || target == status.ISSUED) && order.received > order.total_receivable)
                || target == status.CANCELED
            ){
                //Cộng tiền thừa vào tài khoản nếu có.
                const Payment = this.db.getModel('lia.customer.payment', this.context);
                await Payment.pay_to_account(order, {total_receivable: 0});
            }
            let _client = await this.pool.connect();
            try{
                await _client.query("BEGIN");
                if (!order.meta){
                    order.meta = {};
                }
                order.meta['status_date_' + target] = new Date();
                let rs = await super._write({
                    id,
                    status: target,
                    meta: order.meta
                }, {_client}, {no_db_log: true});
                const History = this.db.getModel('sale.order.history');
                await History.write({
                    order_id: id,
                    category: 'update-status',
                    action: 'Chuyển trạng thái: ' + status._properties[target].text,
                    who: this.user.username,
                    info: {from: order.status, to: target}
                }, {_client});
                await _client.query("COMMIT");
                _client.emit('committed');
                await this.db.log(this.user.username, 'Cập nhật trạng thái', 'sale.order.update', {id, from: order.status, to: target}, id);
                return rs;
            }catch (e) {
                await _client.query("ROLLBACK");
                throw e;
            } finally {
                _client.release();
            }
        } else {
            throw new Error("Không thể thay đổi trạng thái.")
        }
    }

    async _write_after_draft(data, order, options){
        let allow_changes = {
            id: data.id,
            notes: data.notes,
            billing_notes: data.billing_notes,
            shipping_notes: data.shipping_notes,
            shipping_mobile: data.shipping_mobile,
            shipping_address: data.shipping_address,
            shipping_name: data.shipping_name,
            shipping_carrier: data.shipping_carrier,
            support: data.support, //nv kinh doanh
            invoice_required: data.invoice_required,            
        }
        if (data.meta && order.meta){
            if (data.meta.btcom_po != order.meta.btcom_po){
                allow_changes.meta = Object.assign(order.meta, {btcom_po: data.meta.btcom_po});
            }
        }
        const Hashtag = this.db.getModel('sys.hashtag');
        Hashtag.process(data.notes, {
            oid: `sale.order:${data.id}`,
            meta: {
                url: {name: 'sale-orders-form', params: {id: data.id}}
            }
        });
        const rs = await super.write(allow_changes, options);
        if (rs.meta && rs.meta.changed){
            const Notes = this.db.getModel('res.notes', this.context);
            const User = this.db.getModel('res.party');
            let content = 'Cập nhật:';
            for(let changed of rs.meta.changed){
                //cần tên user?
                let f = changed;
                let v = data[changed];
                if (changed == 'support'){
                    const user = await User.findById(data[changed]);
                    f = 'NV bán hàng';
                    v = user.name;
                }
                content += `\n- ${f}: ${v}`;
            }
            await Notes.write({oid: 'sale.order:' + data.id, content}, options);
        }
        return rs;
    }

    validate(data, is_insert){
        super.validate(data, is_insert);
        if (data.discount < 0 || data.discount_rate < 0){
            throw new Error('Khuyến mãi không thể nhỏ hơn 0');
        }
        if (is_insert && !data.discount_rate){
            data.discount_rate = 0;
        }
    }
    _calc_cost(lines){
        let c = lines.reduce((prev, cur) => {
            // Line thiếu vat/discount (web gửi null/undefined) → utils.round(null) = NaN → tổng NaN
            // bị LƯU vào DB (float chấp nhận NaN) → mọi SUM dính đơn đó ra NaN → App hiện 0đ.
            // Chuẩn hoá về 0 (đúng default cột sale_order_line) trước khi tính.
            normalizeLineMoney(cur);
            cur.vat = utils.round(cur.vat, 2);
            if (cur.discount_rate > 0){
                cur.discount = utils.round(cur.discount_rate * cur.price / 100, DISCOUNT_PRECISION);
            }
            return prev + utils.round((cur.price - cur.discount) * cur.quantity * (1 + cur.vat / 100), 2);
        }, 0);
        return utils.round(c, 2);
    }
    async update_receivables(data){
        const StorerUser = this.db.getModel('wh.storer.user', this.context);
        let order = await this.findById(data.id);
        if (!(await StorerUser.has_access(order.owner))){
            throw new Error('E001: Bạn không có quyền thực hiện với chủ hàng này');
        }
        //prepare lines
        let _client = await this.pool.connect();
        try{
            //start transaction
            await _client.query("BEGIN");
            if (data.receivables){
                const Receivable = this.db.getModel('sale.receivable');
                let db_receivables = await Receivable.search([['order_id', '=', order.id]]);
                for(let r of db_receivables){
                    if (!data.receivables.find(re => re.id == r.id)){
                        await Receivable.remove([['id', '=', r.id]], {_client});
                    }
                }
                for(let r of data.receivables){
                    r.order_id = order.id;
                    await Receivable.write(r, {_client});
                }
            }
            await _client.query("COMMIT");
            _client.emit('committed');
            return order;
        }catch(e){
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }
    }

    /**
     * Kiểm giá 1 dòng đơn so với bảng giá (đơn vị cơ bản). Ném lỗi nếu vi phạm.
     * - Dòng KM đặt giá (SET_PRICE): bỏ qua mọi kiểm.
     * - COMBO: KHOÁ giá — giá phải đúng bảng giá (đã chọn bậc), KHÔNG cho sửa tay, bất kể
     *   opt_change_price của bảng giá.
     * - SP thường: theo opt_change_price (DISALLOW = cấm sửa; ALLOW_HIGHER = không thấp hơn).
     * @param {{is_combo?:boolean, code:string, name:string}} product
     * @param {{opt_change_price:number}} saleprice
     * @param {number} list_price - giá bảng giá đã chọn bậc (1 ĐVCB)
     * @param {number} base_price - giá dòng quy về 1 ĐVCB
     * @param {number} promotion_status
     */
    _assert_line_price(product, saleprice, list_price, base_price, promotion_status){
        if (promotion_status == PROMO_STATUS.SET_PRICE){
            return;
        }
        //Làm tròn 2 vế về 2 chữ số trước khi so — giá bậc theo ĐƠN VỊ quy về ĐVCB là số lặp
        //(vd 300000/thùng ÷ 10 = 30000, nhưng 290000/15 = 19333.33…) → so thô dễ chặn oan
        //khi bán ĐÚNG giá bảng giá. Đồng nhất với nhánh combo.
        const listR = utils.round(list_price, 2);
        const baseR = utils.round(base_price, 2);
        if (product.is_combo && baseR !== listR){
            throw new Error(`Không được sửa giá combo: ${product.code} ${product.name}`);
        }
        if (saleprice.opt_change_price != SALE_PRICE_UPDATE_PRICE.ALLOW){
            if (saleprice.opt_change_price == SALE_PRICE_UPDATE_PRICE.DISALLOW && baseR !== listR){
                throw new Error(`Không được phép sửa giá ${product.code} ${product.name}`);
            }
            if (saleprice.opt_change_price == SALE_PRICE_UPDATE_PRICE.ALLOW_HIGHER && baseR < listR){
                throw new Error(`Không được bán giá thấp hơn bảng giá:  ${product.code} ${product.name}`);
            }
        }
    }

    /**
     * Chặn tạo đơn cho KH đã ngưng hoạt động (wh_customer.active = false).
     * Đặt ở sale.order vì MỌI kênh đặt hàng (web, App CVKD bt.saleman, App Member
     * bt.member.order, đồng bộ nhanh.vn/cnv, tp.order) đều đi qua sale.order.write.
     */
    async _assert_customer_active(customer_id){
        return assertCustomerActive(this.db, customer_id, 'tạo đơn hàng');
    }

    async _do_write(data, options={}){
        const Line = this.db.getModel('sale.order.line', this.context);
        const Sequence = this.db.getModel('res.sequence', this.context);
        const StorerUser = this.db.getModel('wh.storer.user', this.context);
        const Hashtag = this.db.getModel('sys.hashtag');
        const Product = this.db.getModel('product');
        const Unit = this.db.getModel('res.unit');
        // PHẢI truyền this.context: sale.price.search lọc theo chủ hàng của user
        // (wh.storer.user theo party_id) trừ khi user có ALL_STORER. Lấy model KHÔNG
        // context thì rơi về user của request — App Member không phải storer-user nên
        // bảng giá gán riêng chủ hàng bị lọc sạch và findById ném "Cannot find
        // sale.price with id N" dù bảng giá tồn tại. bt.member.order chạy với context
        // admin chính là để qua được scope này — đừng đánh rơi nó ở đây.
        const SalePrice = this.db.getModel('sale.price', this.context);
        const SalePriceItem = this.db.getModel('sale.price.item', this.context);

        const saleprice = await SalePrice.findById(data.sale_price);

        let lines = data.lines.filter(l => l.quantity > 0 && l.is_combo_item !== true).map(l => {
            return l;
        });

        let weight = 0;
        for (let line of lines) {
            if (line.issue_code == 3){
                line.issue_code = 1;
            }
            if (line.issue_code == 1 && line.promotion_status != 1){
                line.promotion_status = 3;
            }
            let product = await Product.findById(line.product)
            if(!product.salable){
                throw new Error(`Sản phẩm ${product.code}.${product.name} không được phép bán`);
            }
            let unit = await Product.check_unit(line.product, line.unit);
            if (!unit){
                throw new Error(`Sản phẩm ${product.code}.${product.name} chọn sai đơn vị tính`);
            }
            const qty_base = Unit.to_base_quantity({rate: unit.unit_rate, factor: unit.unit_factor}, line.quantity);
            //check bảng giá
            const sale_price_item = await SalePriceItem.first([['sale_price', '=', saleprice.id], ['product', '=', line.product]]);
            //cần lấy giá theo đơn vị cơ bản
            if (saleprice.opt_exclusive == SALE_PRICE_OPT_EXCLUSIVE.DISALLOW && !sale_price_item){
                throw new Error('Không được chọn sản phẩm ngoài bảng giá');
            }
            if (sale_price_item){
                //Giá bảng giá áp dụng = giá đã CHỌN BẬC theo số lượng của dòng (ĐVCB).
                //Chưa cấu hình bậc ⇒ resolve_tier_price trả đúng sale_price_item.price (như cũ).
                const tier = await SalePrice.resolve_tier_price(sale_price_item, qty_base);
                //Quy giá dòng (theo ĐVT) về 1 ĐVCB để so với list_price (đã theo ĐVCB):
                //base_price = line.price × quantity / qty_base = line.price / factor.
                //CHÚ Ý: KHÔNG phải × qty_base/quantity (ngược chiều → phồng theo factor, làm
                //ALLOW_HIGHER lọt giá thấp khi đặt theo thùng — đơn 74239/DAUAN1012).
                const base_price = line.price * line.quantity / qty_base;
                this._assert_line_price(product, saleprice, tier.price, base_price, line.promotion_status);
            }
            weight += utils.round(product.weight * qty_base, 2);
        }
        let current_lines = [];

        if (data.id){
            let order = await this.findById(data.id);
            // Đổi KH trên đơn đang sửa cũng là "chọn KH mới" → phải chặn KH ngưng.
            // Đơn cũ giữ nguyên KH thì KHÔNG chặn: KH ngưng sau khi đơn đã tồn tại vẫn phải
            // sửa/duyệt/giao được cho xong.
            if (data.customer && Number(data.customer) !== Number(order.customer)){
                await this._assert_customer_active(data.customer);
            }
            if (status._properties[order.status].update !== true){
                if (data.shipping_carrier && data.shipping_carrier != order.shipping_carrier){
                    const Map = this.db.getModel('sale.tp.order');
                    const map = await Map.search([['sale_order', '=', order.id]]);
                    const TpOrder = this.db.getModel('tp.order');
                    for(let m of map){
                        await TpOrder.update_carrier(m.tp_order, data.shipping_carrier, {_client: options._client});
                    }
                }

                return this._write_after_draft(data, order, options);
            }
            current_lines = await Line.search([['order_id', '=', data.id]], {});
            delete data.code;
            delete data.status;
        }else{
            if (data._code){
                data.code = data._code;
            }else{
                let sequence = await Sequence.findById('sale.order.seq');
                data.code = await Sequence.generate(sequence, data);
            }
            data.received = 0;
            data.total_receivable = 0;
            data.status = status.DRAFT;
            data.created_by = this.user.username;
            data.payment_status = payment_status.AWAIT;
            data.support = data.support || this.user.party_id;
            data.invoice_issued = false;
            data.invoice_required = !!data.invoice_required;
            await this._assert_customer_active(data.customer);
        }
        //kiem tra bang gia
        if (options._allow_expired_sale_price !== true){
            // this.context vì is_available đọc qua search — cùng bẫy scope chủ hàng ở trên.
            const SalePrice = this.db.getModel('sale.price', this.context);
            let is_sale_price_ok = await SalePrice.is_available(data.sale_price, data.owner);
            if (!is_sale_price_ok){
                throw new Error('E500: Vui lòng chọn bảng giá còn hạn sử dụng');
            }
        }

        if (!(await StorerUser.has_access(data.owner))){
            throw new Error('E504: Bạn không có quyền thực hiện với chủ hàng này');
        }
        
        //before discount
        //phai tính total cost lần 1 ở đây để các ctkm sử dụng
        data.total_cost = this._calc_cost(lines);

        if (!data.meta){
            data.meta = {};
        }
        data.meta.weight = weight;
        
        //loai bo cac dong nay de tinh toan lai.
        lines = lines.filter(l => l.promotion_status != 1);
        const Promo = this.db.getModel('sale.promo');
        await Promo.find_and_apply(data, lines);
        lines = lines.concat(data._promotion_lines);
        //calculate discount and total receivable after promotion.

        //tính lại total_cost vì sau khi áp dụng km thì giá trị này có thể thay đổi.
        data.total_cost = this._calc_cost(lines);
        if (data.discount_rate > 0){
            data.discount = data.total_cost * utils.round(data.discount_rate / 100, DISCOUNT_PRECISION);
        }else if (!data.discount){
            data.discount = 0;
        }
        if (data.discount > data.total_cost){
            throw new Error('Giá trị khuyến mại lớn hơn đơn hàng');
        }
        if (!data.receivables){
            data.receivables = [];
        }
        //một số đơn không thể tính được tổng thu, nên sẽ truyền tổng thu đã tính sẵn
        //lưu số này luôn.
        if (options._total_receivable){
            data.total_receivable = utils.round(options._total_receivable, 2);
        }else{
            data.total_receivable = utils.round(data.total_cost + data.receivables.reduce((prev, item) => { return prev + item.amount}, 0) - data.discount, 2);    
        }

        // Chặn NaN vào DB (root cause "0đ"): tổng không hữu hạn → ném lỗi, KHÔNG lưu lặng lẽ.
        // Lưu ý NaN < 0 là false nên check dưới không bắt được — phải assert riêng.
        assertFiniteTotals(data, lines);
        // Kênh App (bt.saleman) bật cờ này: đơn có dòng hàng mà tổng 0đ là vô lý → chặn.
        // KHÔNG bật mặc định: đơn web tặng hàng/KM 100% có total_cost = 0 hợp lệ.
        if (options._forbid_zero_total === true){
            assertNonZeroTotal(data, lines);
        }
        if (data.total_receivable < 0){
            throw new Error('Giá trị đơn hàng nhỏ hơn 0');
        }
        if (options._set_cod_amount === true){
            data.cod_amount = utils.round(data.total_receivable, 2);
        }
        //prepare lines
        let unchanged_ids = lines.filter(l => l.id).map(l => l.id);
        let should_removed = new Set(current_lines.map(l => l.id).filter(l => {
            return !unchanged_ids.includes(l);
        }));
        let reuse_ids = should_removed.values();
        for(let line of lines){
            if (!line.id){
                let id = reuse_ids.next();
                if (id.value){
                    line.id = id.value;
                    //NOTES: co the can reset nhung truong khac khi su dung lai id.
                    if (line.promotion_status == null){
                        line.promotion_status = 0;
                    }
                    should_removed.delete(id.value);
                }
            }
        }
        should_removed = Array.from(should_removed);
        let new_lines = lines.filter(l => l.quantity > 0);
        
        let lines_changed = false;
        let _client = options._client;
        let order = await super.write(data, {_client});
        await Hashtag.process(data.notes, {
            oid: `sale.order:${order.id}`,
            meta: {
                url: {name: 'sale-orders-form', params: {id: order.id}}
            },
            _client,
        })

        for(let line of should_removed){
            await Line.remove([['id', '=', line]], {_client});
        }
        for(let line of new_lines){
            line.order_id = order.id;
            line.owner = data.owner;
            let rs = await Line.write(line, {_client});
            if (rs.meta.row_count > 0){
                lines_changed = true;
            }
        }
        if (data.quotation){
            const Quote = this.db.getModel('sale.order.quotation');
            await Quote.write({
                id: order.id,
                quotation: data.quotation
            }, {_client});
            const Quotation = this.db.getModel('sale.quotation', {user: {admin: true, username: 'system', party_id: this.user.party_id}});
            await Quotation.set_status(data.quotation, Quotation.STATUS.ORDER_CREATED);
        }
        if (data.receivables){
            const Receivable = this.db.getModel('sale.receivable');
            let db_receivables = await Receivable.search([['order_id', '=', order.id]], {_client});
            //fix loi khi copy. vi khi copy thi receivable co id cua don hang goc.
            for(let r of data.receivables){
                let indb = db_receivables.find(re => re.id == r.id);
                if (!indb){
                    delete r.id;
                }
            }
            for(let r of db_receivables){
                if (!data.receivables.find(re => re.id == r.id)){
                    await Receivable.remove([['id', '=', r.id]], {_client});
                }
            }
            for(let r of data.receivables){
                r.order_id = order.id;
                await Receivable.write(r, {_client});
            }
        }
        if (order.meta.row_count > 0 || lines_changed){
            //username, action, category, info, objectid
            this.db.log(this.user.username, order.meta.is_update ? 'cập nhật' : 'tạo đơn', 'sale.order', data, order.id);
        }
        return order;
    }

    async write(data, options={}){
        //_set_cod_amount: true cho phép tự động đặt cod_amount = total_receivable khi tạo đơn hàng.
        if (data.payment_method == payment_method.COD 
            && options._set_cod_amount !== true
            && (!data.cod_amount || data.cod_amount <= 0)){
            throw new Error('Chưa nhâp số tiền thu COD');
        }
        if (options._client){
            return this._do_write(data, options);
        }else{
            let _client = await this.pool.connect();
            try{
                await _client.query("BEGIN");
                let order = await this._do_write(data, Object.assign({_client}, options));
                await _client.query("COMMIT");
                _client.emit('committed');
                return order;
            }catch(e){
                await _client.query("ROLLBACK");
                throw e;
            } finally {
                _client.release();
            }
        }
    }

    async _search(domain, option, extra){
        let options = Object.assign({joins: []}, option);
        let domains = core.utils.cloneDomains(domain);
        let opt_mod = {joins: []}
        if (!this._user_can(auth.ALL_STORER)){
            //dung chung config owner voi module warehouse.
            const StorerUser = this.db.getModel('wh.storer.user', this.context);
            let my_storer = await StorerUser.search([['party', '=', this.user.party_id]]);
            domains.unshift(['owner', 'IN', my_storer.map(s => s.storer)]);
        }
        
        let search_by_product = domains.find(d => d[0] == 'product');
        if (search_by_product){
            opt_mod.distinct_on = 'sale_order.id';
            opt_mod.joins.push({to: 'sale.order.line', by: 'id', column: 'order_id', as: 'line'});
            opt_mod.joins.push({to: 'product', by: 'line.product', column: 'id', as: 'product'});
            domains.push('|');
            domains.push(['product.code', 'ilike', search_by_product[2]])
            domains.push(['product.name', 'ilike', search_by_product[2]])
            domains.splice(domains.indexOf(search_by_product), 1);
        }
        opt_mod.joins = options.joins.concat(opt_mod.joins);
        return super._search(domains, Object.assign({}, options, opt_mod), extra);
    }

    async dropdown(domains, opts ={}){
        opts.fields = ['id', 'code'];
        let records = await this._search(domains, opts);
        for(let record of records){
            record.name = record.code;
        }
        return records;
    }
    async search(domains, options={}){
        if (options.dropdown == true){
            return this.dropdown(domains, options);
        }
        let records = await this._search(domains, options);
        const SaleOrderReturn = this.db.getModel('sale.order.return');
        const SaleLia = this.db.getModel('sale.liability', this.context);

        for(let record of records){
            if (record.status){
                let _status = status._properties[record.status];
                record.status_text = _status ? _status.text : record.status;
                record._status = _status;
            }
            if (record.payment_method){
                record.payment_method_text = payment_method._properties[record.payment_method].text;
            }
            if (record.payment_status){
                record.payment_status_text = payment_status._properties[record.payment_status].text;
            }
            if (options.get_issue_date){
                let lia = await SaleLia.first([['sale_order', '=', record.id], ['effective_date', '<>', 'NULL']], {
                    orderBy: ['effective_date', 'desc']
                });
                if (lia){
                    record.issue_date = lia.effective_date;
                }
            }
            if (!record.discount){
                record.discount = 0;
            }
            if(options.get_return_orders) {
                let orders = await SaleOrderReturn.search([['order_id', '=', record.id]], {
                    fields: ['id', 'code']
                });
                record.order_return = orders;
            }
        }
        return records;
    }

    async issue_invoice(id, opts={}){
        //lay thong tin.
        const Customer = this.db.getModel('wh.customer');
        const Line = this.db.getModel('sale.order.line');
        const order = await this.findById(id);
        if (order.invoice_issued){
            throw new Error('Đã xuất hóa đơn');
        }
        const SaleInvoice = this.db.getModel('sale.order.invoice');
        
        // const exist_invoice = await SaleInvoice.first([['id', '=', order.id]]);
        // if (exist_invoice && exist_invoice.status != INVOICE_STATUS.FAILED){
        //     throw new Error('Đã tạo hóa đơn');
        // }

        const History = this.db.getModel('sale.order.history');
        const customer = await Customer.findById(order.customer);
        order.customer_code = customer.code;
        order.customer_tax_code = customer.tax_code;

        const billing_address = order.billing_address || customer.address;
        if (billing_address){
            const Address = this.db.getModel('res.address');
            const addr = await Address.findById(billing_address);
            order.customer_address = addr.display_text;
        }else{
            order.customer_address = customer.address_raw;
        }
        const lines = await Line.search([['order_id', '=', order.id]], {
            joins: [
                {to: 'product', by: 'product', as: 'product'},
                {to: 'res.unit', by: 'product.default_uom', as: 'unit'}],
            fields: ['sale_order_line.*', 
                'product.vat',
                'product.code', 
                'product.name', 
                'unit.display_name'
            ]
        });
        order.lines = lines;
        //lay thong tin provider
        const Setting = this.db.getModel('res.setting');
        const provider_id = await Setting.readStr(`sale.order.invoice.${order.owner}`);
        const ServiceProvider = this.db.getModel('sys.service.provider');
        const provider = await ServiceProvider.get_provider(provider_id);
        if (!provider){
            throw new Error("Chưa cấu hình đơn vị cung cấp hóa đơn");
        }
        
        order.invoice_ref = crypto.randomUUID();
        
        await SaleInvoice.write({
            id: order.id,
            invoice_ref: order.invoice_ref,
            status: INVOICE_STATUS.PENDING,
            meta: {
                type: opts.type,
            }
        });
        await History.write({
            order_id: order.id,
            category: 'create-invoice',
            action: 'Tạo hóa đơn ' + opts.type,
            who: this.user.username,
            info: {
                ref: order.invoice_ref,
                opts
            }
        });
        let result = await provider.createInvoice(order, opts);
        result = result[order.invoice_ref];
        //update result
        if (result.Success){
            await SaleInvoice.write({
                id: order.id,
                status: INVOICE_STATUS.CREATED
            });
        }else{
            await SaleInvoice.write({
                id: order.id,
                status: INVOICE_STATUS.FAILED
            });
            throw new Error(result.ErrorMessage || result.Message);
        }
        return order;
    }

    async read(domains, options){
        let records = await this.search(domains, options);
        const Line = this.db.getModel('sale.order.line');
        const Parent = this.db.getModel('sale.order.parent');
        const Receivable = this.db.getModel('sale.receivable');
        const PaymentDetail = this.db.getModel('lia.customer.payment_detail');
        const Customer = this.db.getModel('wh.customer');
        const Combo = this.db.getModel('product.combo');
        const Unit = this.db.getModel('res.unit');
        const SalePrice = this.db.getModel('sale.price');

        for(let i=0; i<records.length; i++){
            let record = records[i];
            const customer = await Customer.findById(record.customer);
            record.customer_tax_code = customer.tax_code;
            record._editable = status._properties[record.status].update;
            record._skip_promotion = record.promotion_status == SaleOrder.PROMOTION_MANUAL;
           
            let children = await Parent.search([['parent', '=', record.id]], {
                joins: [{to: 'sale.order', by: 'id', as: 'o'}],
                fields: ['o.code', 'o.status', 'o.discount', 'sale_order_parent.id']
            });
            if (children.length > 0){
                record.children = [];
                record.lines = [];
                for(let child of children){
                    let child_lines = await Line.search([['order_id', '=', child.id]], {
                        includes: ['product', 'unit'],
                        fields: ['sale_order_line.*', 
                            'product.code', 'product.name', 
                            'product.weight',
                            'product.salable',
                            'unit.display_name', 
                            'unit.rate', 
                            'unit.precision',
                            'unit.factor']
                    });
                    record.children.push({
                        id: child.id,
                        code: child.o_code,
                        receivables: await Receivable.search([['order_id', '=', child.id]]),
                        status: child.o_status,
                        status_text: status._properties[child.o_status].text,
                        discount: child.o_discount,
                        _status: status._properties[child.o_status],
                        lines: child_lines.map(l => {
                            l.weight = l.product_weight > 0 ? (l.product_weight * l.qty_base) : 0;
                            l.unit_obj = {rate: l.unit_rate, factor: l.unit_factor, precision: l.unit_precision}
                            return l;
                        })
                    });
                    record.lines = record.lines.concat(child_lines);
                }
            }else{
                let items = await Line.search([['order_id', '=', record.id]], {
                    includes: ['product', 'unit'],
                    fields: ['sale_order_line.*', 
                        'product.vat',
                        'product.code', 
                        'product.weight',
                        'product.name', 'product.salable',
                        'unit.display_name', 
                        'unit.precision', 
                        'unit.rate', 'unit.factor']
                });
                record.lines = items.map((l, i) => {
                    l._index = i + 1;
                    l.weight = l.product_weight > 0 ? (l.product_weight * l.qty_base) : 0;
                    l.unit_obj = {rate: l.unit_rate, factor: l.unit_factor, precision: l.unit_precision}
                    return l;
                });
            }
            record.weight = record.lines.reduce((prev, l) => (l.weight || 0) + prev, 0);
            record.receivables = await Receivable.search([['order_id', '=', record.id]]);
            record.next_status = status_flow.filter(s => s.from == record.status 
                && s.to != status.DRAFT
                && s.to != status.ISSUED_PARTLY).map(s => {
                return {
                    id: s.to,
                    text: status._properties[s.to].text
                }
            })
            record.inventories = await this._get_inventory(record.id);
            record.tporders = await this._get_transportation(record.id);
            record.payments = await PaymentDetail.get_order_payment(record.id);
            record.payment_total = record.payments.reduce((prev, p) => { return prev + p.amount}, 0);
            //tách sản phẩm combo thành các sản phẩm thành phần (view only)
            //có thể sẽ cần bật tắt theo chủ hàng.
            const combo = await Combo.search(
                [['product', 'IN', record.lines.map(l => l.product)]], 
                {
                    includes: ['item', 'unit'],
                    fields: [
                        "*", 
                        'unit.display_name', 'unit.rate', 'unit.factor', 'unit.precision',
                        'item.vat', 'item.code', 'item.name', 'item.weight'
                    ]
                });
            if (combo.length > 0){
                let lines = [];// = record.lines;
                for(let line of record.lines){
                    let sub = combo.filter(c => c.product == line.product);
                    if (sub.length > 0){
                        line.combo_items = [];
                        let i = 0;
                        //Giá thành phần lấy theo BẢNG GIÁ của đơn (bậc thang → bảng giá TP →
                        //product_combo). Không đổi giá dòng combo (line.price).
                        const priceMap = await SalePrice.resolve_combo_item_prices(record.sale_price, line.product, line.qty_base, sub);
                        for(let p of sub){
                            let qty_base = line.qty_base * p.quantity;
                            let quantity = Unit.to_unit_quantity({rate: p.unit_rate, factor: p.unit_factor}, qty_base);
                            line.combo_items.push({
                                id: line.id,
                                locked: true,
                                is_combo_item: true,
                                _combo_index: ++i,
                                _corelation: p.qty_unit,
                                product: p.item,
                                product_vat: p.item_vat,
                                product_code: p.item_code,
                                product_name: p.item_name,
                                product_weight: p.item_weight,
                                unit: p.unit,
                                unit_display_name: p.unit_display_name,
                                unit_precision: p.unit_precision,
                                unit_rate: p.unit_rate,
                                unit_factor: p.unit_factor,
                                weight: qty_base * p.item_weight,
                                unit_obj: {rate: p.unit_rate, factor: p.unit_factor, precision: p.unit_precision},
                                quantity,
                                qty_base,
                                price: (priceMap[p.item] != null ? priceMap[p.item] : p.price),
                                meta: line.meta,
                                product_salable: true,
                                vat: line.vat,
                                discount: 0,
                                discount_rate: line.discount_rate,
                            });
                        }
                    }
                    lines.push(line);
                }
                record.lines = lines;
            }
            record = await applyFilters('sale.order_record_read', record, this);
        }
        return records;
    }

    async _get_transportation(order){
        const TpOrder = this.db.getModel('tp.order');
        const tporders = await TpOrder.search([['m.sale_order', '=', order]], {
            joins: [{to: 'sale.tp.order', by: 'id', column: 'tp_order', as: 'm'}],
            fields: ['tp_order.id', 'tp_order.code', 'tp_order.carrier_info']
        });
        return tporders;
    }

    async _get_inventory(order){
        const OrderInv = this.db.getModel('sale.order.inventory');
        const Inv = this.db.getModel('wh.inventory', {user: {username: 'system', admin: true}});
        let rs = await this.pool.query({
            text: `SELECT inv.* FROM
            wh_inventory inv 
            JOIN sale_liability lia ON lia.inventory = inv.id
            WHERE lia.sale_order = $1`,
            values: [order]
        })
        let inv = rs.rows;
        let invmap = await OrderInv.first([['id', '=', order]]);
        if (invmap){
            let more = await Inv.first([['id', '=', invmap.inventory]]);
            if (more){
                inv.push(more);
            }
        }
        for(let i of inv){
            let d = await Inv.get_effective_date(i.id);
            i.status_text = Inv.status_text(i.status);
            i.ship_date = d.ship_date;
            i.receive_date = d.receive_date;
        }
        return inv;
    }

    async _split_write(data, options){
        const Line = this.db.getModel('sale.order.line', this.context);

        let lines = data.lines.filter(l => l.quantity > 0);
        let current_lines = [];
        if (data.id){
            current_lines = await Line.search([['order_id', '=', data.id]], {});
            delete data.code;
            delete data.status;
        }else{
            data.created_by = this.user.username;
        }
        //before discount
        data.total_cost = this._calc_cost(lines);
        data.total_receivable = utils.round(data.total_cost - data.discount, 3);
        //prepare lines
        let unchanged_ids = lines.filter(l => l.id).map(l => l.id);
        let should_removed = new Set(current_lines.map(l => l.id).filter(l => {
            return !unchanged_ids.includes(l);
        }));
        should_removed = Array.from(should_removed);
        let new_lines = lines.filter(l => l.quantity > 0);
        
        let lines_changed = false;
        let _client = options._client;
        let order = await super.write(data, {_client});
        for(let line of should_removed){
            await Line.remove([['id', '=', line]], {_client});
        }
        for(let line of new_lines){
            line.order_id = order.id;
            line.owner = data.owner;
            let rs = await Line.write(line, {_client});
            if (rs.meta.row_count > 0){
                lines_changed = true;
            }
        }
        if (order.meta.row_count > 0 || lines_changed){
            //username, action, category, info, objectid
            this.db.log(this.user.username, order.meta.is_update ? 'cập nhật' : 'tạo đơn', 'sale.order', data, order.id);
        }
        return order;
    }

    async split(id, lines){
        let order = await this.findById(id);
        if (order.status == status.SPLITTED){
            throw new Error('Đơn hàng đã được tách');
        }
        if (status._properties[order.status].split !== true){
            throw new Error('Không được tách đơn ở trạng thái hiện tại');
        }
        //check owner access
        const StorerUser = this.db.getModel('wh.storer.user', this.context);
        if (!(await StorerUser.has_access(order.owner))){
            throw new Error('E001: Bạn không có quyền thực hiện với chủ hàng này');
        }
        if (lines.find(l => l.qty_split > l.quantity)){
            throw new Error('Số lượng vượt quá số lượng gốc');
        }
        let order1_lines = lines.filter(l => l.qty_split > 0).map(l => {
            return {
                order_id: l.order_id,
                product: l.product,
                quantity: l.qty_split,
                price: l.price,
                discount: l.discount,
                discount_rate: l.discount_rate,
                vat: l.vat,
                issued: l.issued,
                owner: l.owner,
                unit: l.unit,
            }
        });
        let order0_lines = lines.map(l => {
            l.quantity = l.quantity - l.qty_split
            return l;
        }).filter(l => l.quantity > 0);
        if (order1_lines.length < 1 || order0_lines.length < 1){
            throw new Error('Đơn được tách phải chứa sản phẩm');
        }
        const OrderParent = this.db.getModel('sale.order.parent');
        const Receivable = this.db.getModel('sale.receivable');

        let parent = await OrderParent.first([['id', '=', id]], {
            joins: [{to: 'sale.order', by: 'parent', as: 'o'}],
            fields: ['sale_order_parent.*', 'o.code'],
            orderBy: 'seq DESC'
        });
        let parent_code = order.code;
        let _client = await this.pool.connect();
        try {
            await _client.query("BEGIN");
            if (parent){
                //find max
                let max = await OrderParent.first([['parent', '=', parent.parent]], {orderBy: 'seq DESC'});
                parent_code = parent.o_code;
                order.lines = order0_lines;
                let status = order.status;
                await this._split_write(order, {_client});
                delete order.id;
                order.lines = order1_lines;
                order.code = parent_code + "-" + (max.seq + 1);
                order.status = status;
                order.discount = 0;
                order.received = 0;
                let rs = await this._split_write(order, {_client});
                await OrderParent.write({id: rs.id, parent: parent.parent, seq: max.seq + 1}, {_client});
            }else{
                delete order.id;
                order.lines = order1_lines;
                order.code = parent_code + "-1";
                let discount = order.discount;
                if (discount > 0){
                    let cost = this._calc_cost(order1_lines);
                    if (cost > discount){
                        order.discount = discount;
                        discount = 0;
                    }else{
                        order.discount = cost;
                        discount = discount - cost;
                    }
                }else{
                    discount = 0;
                    order.discount = 0;
                }
                order.received = 0;
                let rs = await this._split_write(order, {_client});
                await OrderParent.write({id: rs.id, parent: id, seq: 1}, {_client});
                order.lines = order0_lines;
                order.code = parent_code + "-2";
                order.discount = discount;
                rs = await this._split_write(order, {_client});
                await Receivable.remove([['order_id', '=', id]]);
                await OrderParent.write({id: rs.id, parent: id, seq: 2}, {_client});
                await super.write({
                    id, status: status.SPLITTED
                },  {_client});
            }
            //history?
            await _client.query("COMMIT");
            _client.emit('committed');
            return;
        } catch(e){
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }
    }

    async prepare_misa(domains){
        const Line = this.db.getModel('sale.order.line');
        const Parent = this.db.getModel('sale.order.parent');
        const Receivable = this.db.getModel('sale.receivable');

        let orders = await this.search(domains, {});
        let rows = [];

        for(let order of orders){
            order.receivables = await Receivable.search([['order_id', '=', order.id]]);
            let lines = await Line.search([['order_id', '=', order.id]], {
                includes: ['product', 'unit'],
                fields: ['sale_order_line.*', 'product.code', 'product.name', 'unit.display_name', 'unit.rate', 'unit.factor']
            });
            lines.map(l => {
                l.order = order;
                return l;
            });
            rows = rows.concat(lines);
        }
        return {
            rows
        }
    }

    async _read_for_print(domains, options){
        let records = await this.read(domains, options);
        const Address = this.db.getModel('res.address');
        const Bank = this.db.getModel('sale.storer.bankaccount');
        const ProductCombo = this.db.getModel('product.combo');
        const Product = this.db.getModel('product');
        
        for(let record of records){
            //setting vietqr code for payment.
            //tim ma ngan hang va so tai khoan cua chu hang nay.
            let ba = await Bank.first([['owner', '=', record.owner]]);
            if (ba){
                record.vietqr = gen_vietqr(ba.bin, ba.account, record.total_receivable, `Tt don hang ${record.code}`);
            }
            
            if (record.billing_address){
                let address = await Address.findById(record.billing_address, {});
                record.billing_address = address.display_text;
            }
            if (record.shipping_address){
                let address1 = await Address.findById(record.shipping_address, {});
                record.shipping_address = address1.display_text;
            }
            record.total_receivable_text = moneyToText(record.total_receivable);

            //tạo thêm các dòng phụ nếu sản phẩm là combo.
            if (options.expand_combo){
                let lines = [];
                let i = 1;
                for(let line of record.lines){
                    line.$$index = i++;
                    lines.push(line);
                    let items = await ProductCombo.search([
                        ['product', '=', line.product]
                    ], {
                        includes: ['item', 'unit'],
                        fields: ['*', 'item.code', 'item.name', 'unit.display_name']
                    });
                    if (items.length > 0){
                        for(let item of items){
                            lines.push({
                                product_code: item.item_code,
                                product_name: item.item_name,
                                unit_display_name: item.unit_display_name,
                                quantity: line.qty_base * item.qty_unit,
                            })
                        }
                    }
                }
                record.lines = lines;
            }
        }
        return records;
    }

    async pre_create_request(id){
        const Lia = this.db.getModel('sale.liability.line');
        const created = await Lia.count_created(id);
        const order = await this.findById(id);
        return {
            requested: created,
            decompose_combo: (order.meta && order.meta.channel == 'bt.saleman')
        }
    }

    /** Tao yeu cau xuat kho */
    async create_request(id, opts){
        opts = opts || {};
        const Inventory = this.db.getModel('wh.inventory', this.context);
        const TpOrder = this.db.getModel("tp.order", this.context);
        const Warehouse = this.db.getModel("wh.warehouse");
        const OrderInv = this.db.getModel("sale.order.inventory", this.context);
        const StorerUser = this.db.getModel('wh.storer.user', this.context);
        const History = this.db.getModel('sale.order.history');
        const Liability = this.db.getModel('sale.liability', this.context);
        const LiabilityLine = this.db.getModel('sale.liability.line');
        const SalePromo = this.db.getModel('sale.promo');

        let blackhole = await Warehouse.search([['type', '=', 'blackhole']]);
        if (blackhole.length){
            blackhole = blackhole[0].id;
        }else{
            blackhole = 0;
        }
        if (!opts.source){
            throw new Error('Chưa chọn kho xuất hàng');
        }
        const order = (await this.read([['id', '=', id]]))[0];
        if (order.status < status.APPROVED){
            throw new Error('Chưa được phép yêu cầu xuất kho');
        }

        if (!order.shipping_mobile || !order.shipping_name || !order.shipping_address){
            throw new Error('Chưa đủ thông tin người nhận hàng');
        }

        if (!(await StorerUser.has_access(order.owner))){
            throw new Error('E001: Bạn không có quyền thực hiện với chủ hàng này');
        }

        let exist = await OrderInv.count([['id', '=', id]]);
        if (exist > 0){
            throw new Error('Đơn hàng đã tạo yêu cầu xuất kho');
        }

        let lines = opts.lines;
        if (!lines || !lines.length){
            throw new Error('Chưa chọn sản phẩm')
        }
        
        const OrderLine = this.db.getModel('sale.order.line');
        let created = await LiabilityLine.count_created(order.id);
        for(let line of lines){
            //parse number and round to 2 digits
            line.quantity = utils.round(line.quantity, 2);
            let c = created.find(l => l.id == line.order_line_id);
            if (c && c.quantity + line.quantity > c.qty_max){
                throw new Error('Số lượng vượt quá số lượng trong đơn hàng');
            }
            let ol = await OrderLine.findById(line.order_line_id);
            if (line.quantity > ol.quantity){
                throw new Error('Số lượng vượt quá số lượng trong đơn hàng');
            }
            
            const max = c ? c.qty_max - c.quantity : ol.quantity;
            if (opts.decompose_combo === true && line.quantity != max){
                throw new Error('Phải xuất kho toàn bộ sản phẩm khi tách combo');
            }
            if (line.product != ol.product ||
                line.unit_id != ol.unit ||
                line.price != ol.price){
                    throw new Error("Invalid data");
                }
            line.qty_base = line.quantity * ol.qty_base / ol.quantity;
            line.promotion_status = ol.promotion_status;
            line.issue_code = ol.issue_code;
        }

        let _client = opts._client || (await this.pool.connect());
        try{
            //tách combo thành các sản phẩm thành phần nếu có. chỉ tách khi tạo yêu cầu xuất kho, không tách khi hiển thị đơn hàng.
            //nếu tách combo, bắt buộc phải xuất kho toàn bộ sản phẩm
            if (opts.decompose_combo === true){
                const ProductCombo = this.db.getModel('product.combo');
                const SalePrice = this.db.getModel('sale.price');
                let new_lines = [];
                for(let line of lines){
                    let combo = await ProductCombo.search([['product', '=', line.product]], {
                        includes: ['item', 'unit'],
                        fields: ['*', 'item.code', 'item.name', 'unit.display_name']
                    });
                    if (combo.length > 0){
                        //Giá thành phần lấy theo BẢNG GIÁ (bậc thang → bảng giá TP →
                        //product_combo). Reconciliation vẫn kiểm Σ thành phần == giá dòng combo.
                        const priceMap = await SalePrice.resolve_combo_item_prices(order.sale_price, line.product, line.qty_base, combo);
                        //phải chuyển sang % thì mới chia đều được.
                        if (line.discount > 0 && !line.discount_rate){
                            line.discount_rate = utils.round(line.discount * 100 / (line.price * line.quantity), 2);
                        }
                        let item_cost = 0;
                        for(let item of combo){
                            const unit_price = (priceMap[item.item] != null) ? priceMap[item.item] : item.price;
                            new_lines.push({
                                code: item.item_code,
                                name: item.item_name,
                                product: item.item,
                                unit_id: item.unit,
                                unit: item.unit_display_name,
                                quantity: line.qty_base * item.qty_unit,
                                price: unit_price,
                                order_line_id: line.order_line_id,
                                promotion_status: line.promotion_status,
                                issue_code: line.issue_code,
                                discount: 0,
                                discount_rate: line.discount_rate,
                                vat: line.vat,
                                meta: line.meta
                            });
                            item_cost += unit_price * line.qty_base * item.qty_unit;
                        }
                        //check giá. giá của combo phải khớp với giá của từng thành phần.
                        //làm tròn 2 vế 2 chữ số để tránh lệch float khi giá bậc = Σ(thành phần).
                        if (utils.round(item_cost, 2) !== utils.round(line.price * line.quantity, 2)) {
                            throw new Error('Giá của combo không khớp với giá của từng thành phần');
                        }
                    }else{
                        new_lines.push(line);
                    }
                }
                lines = new_lines;
            }

            await _client.query("BEGIN");           
            let inv = await Inventory.write({
                owner: order.owner,
                reference: order.code,
                notes: order.notes,
                destination: blackhole,
                source: opts.source,
                meta: order.meta,
                lines: lines.map(l => {
                let meta = {}; 
                if (l.meta) {
                    meta.packing_code = l.meta.packing_code
                    }
                  return {
                      status: 1, 
                      product: l.product, 
                      unit: l.unit_id, 
                      quantity: l.quantity, 
                      price: l.price,
                      order_line_id: l.order_line_id,
                      issue_code: SalePromo.to_issue_code(l.issue_code),
                      meta: meta
                    }
                }),
                type: 20,
                carrier:{"driver":"","phone":""},
                buyer:{
                    "party":"",
                    "shipto": order.shipping_address,
                    "phone": order.shipping_mobile, 
                    customer: order.customer},
                operation: Inventory.operations.SHIP.id,
                delivery_date: order.expected_delivery,
            }, {_client});
            //await OrderInv.write({id, inventory: inv.id}, {_client});
            if (order.discount_rate){
                let discount = utils.round(order.discount_rate * Liability._calc_cost(lines) / 100, DISCOUNT_PRECISION);
                lines.push({
                    code: 'CK', name: `Chiết khấu ${order.discount_rate}%`, quantity: 1, unit: '', price: -discount, vat: 0, discount: 0, discount_rate: 0
                });
            }
            //neu la phieu dau tien, lay thu khac vao day
            let lcount = await Liability.count([['sale_order', '=', order.id]], {_client});
            if (lcount < 1){
                for(let r of order.receivables){
                    lines.push({
                        code: r.category, name: r.reason, quantity: 1, unit: '', price: r.amount, vat: 0, discount: 0, discount_rate: 0
                    })
                }
                if (!order.discount_rate && order.discount > 0){
                    lines.push({
                        code: 'CK', name: `Chiết khấu`, quantity: 1, unit: '', price: -order.discount, vat: 0, discount: 0, discount_rate: 0
                    });
                }
            }
            
            let lia = await Liability.write({
                owner: order.owner,
                notes: '',
                sale_order: order.id,
                inventory: inv.id,
                lines,
            }, {_client});

            //Mới yêu cầu xuất kho, chưa xuất kho nên không thể thanh toán.
            
            //let lia_amount = Liability._calc_cost(lines);
            // let prepaid = await Payment.get_prepaid(order.id);
            // for(let p of prepaid){
            //     if (lia_amount < p.amount){
            //         await Liability._increase_payment(_client, lia.id, lia_amount);
            //         await Payment.write({id: p.id, amount: p.amount - lia_amount}, {_client});
            //         await Payment.write({
            //             order_id: order.id,
            //             sale_liability: lia.id,
            //             amount: lia_amount,
            //             reference: order.code,
            //             payment: p.payment,
            //         }, {_client});
            //         break;
            //     }else{
            //         await Liability._increase_payment(_client, lia.id, p.amount);
            //         await Payment.write({id: p.id, sale_liability: lia.id}, {_client});
            //         lia_amount -= p.amount;
            //         if (lia_amount <= 0){
            //             break;
            //         }
            //     }
            // }
            //để chuyển phần cọc thừa vào tài khoản thì cần tăng value nên
            //và xóa giá trị thừa của phần cọc.

            if (opts.create_tporder){
                const InvLine = this.db.getModel('wh.inventory.line', this.context);
                const inv_lines = await InvLine.search([['inventory', '=', inv.id]],
                {
                  includes: ['product', 'unit'],
                  fields: ['wh_inventory_line.*', 
                    'product.weight',
                    'product.name', 'product.code', 'id.quantity', 'unit.display_name'],
                  joins: [
                    {to: 'tp.order.wh', by: 'id', column: 'inventory_line'}
                  ],
                  instock: true,
                  _client,
                });
                if (!inv_lines.find(l => l.instock > 0)){
                    throw new Error('Không có hàng để giao');
                }
                const source = await Warehouse.findById(opts.source);
                //neu la xuat ban thi lay dia chi o ben khach hang
                let lines = inv_lines.filter(l => l.status == 1).map(l => {
                    return {
                        quantity: l.quantity,
                        price: l.price,
                        product: l.product_name + ` (${l.unit_display_name})`,
                        product_code: l.product_code,
                        wh_sources: [{id: l.id, quantity: l.quantity}],
                        weight: l.product_weight > 0 ? utils.round(l.product_weight * l.qty_base, 2) : 0,
                        size_h: 0,
                        size_w: 0,
                        size_d: 0,
                    }
                });
                await TpOrder.write({
                    pickup: source.address,
                    drop_point: order.shipping_address,
                    reference: order.code,
                    planned_date: order.expected_delivery,
                    planned_time: order.planned_time,
                    notes: order.shipping_notes,
                    is_cod: opts.is_cod,
                    cod_amount: opts.cod_amount,
                    receiver_name: order.shipping_name || order.shipping_mobile,
                    receiver_phone: order.shipping_mobile,
                    owner: order.owner,
                    carrier: order.shipping_carrier,
                    is_express: order.meta && order.meta.is_express,
                    lines
                }, {_client});
            }
            if (order.status != status.REQUESTED 
                && order.status != status.ISSUED_PARTLY
                && order.status != status.ISSUED){
                await super.write({id: id, status: status.REQUESTED}, {_client});
            }
            await History.write({
                order_id: id,
                category: 'update-status',
                action: 'Lập yêu cầu xuất kho',
                who: this.user.username,
                info: {
                    decompose_combo: opts.decompose_combo === true,
                    create_tporder: opts.create_tporder === true,
                }
            }, {_client});
            await _client.query("COMMIT");
            _client.emit('committed');
            return order;
        }catch(e){
            this.log.error({err: e.message}, 'sale.order create transaction failed');
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            //if the client is from options, do not release.
            if (!opts._client){
                _client.release();
            }
        }
    }

    remove(domains, options){
        let d = [['status', '=', status.DRAFT]];
        if (domains){
            d = d.concat(domains);
        }
        return super.remove(d, options);
    }

    _post_join_process(items, pre){
        for(let item of items){
            if (item[pre+"_status"]){
                let s = item[pre+"_status"];
                item[pre+"_status_text"] = status._properties[s] ? status._properties[s].text : s;
            }
            if (item[pre+"_payment_method"]){
                let p = item[pre+"_payment_method"];
                item[pre+"_payment_method_text"] = payment_method._properties[p] ? payment_method._properties[p].text : p;
            }

            if (item[pre+"_payment_status"]){
                let ps = item[pre+"_payment_status"];
                item[pre+"_payment_status_text"] = payment_status._properties[ps] ? payment_status._properties[ps].text : ps;
            }
        }
    }

    async get_unissued_lines(order){
        let sql = `SELECT line.*, product.name as product_name, product.code as product_code,
            u.display_name as unit_name,
            inv.code as inventory_code
         FROM wh_inventory_line line 
        JOIN sale_liability lia ON line.inventory = lia.inventory
        JOIN product ON line.product = product.id
        JOIN res_unit u ON line.unit = u.id
        JOIN wh_inventory inv ON line.inventory = inv.id
        WHERE lia.sale_order = $1 AND (line.status = $2 OR line.status = $3 OR line.status = $4)`;

        let rs = await this.pool.query({text: sql, values: [order, 1, 11, 9]});
        return rs.rows;
    }

    /**
     * Hủy yêu cầu xuất kho
     * Yêu cầu: hang hóa phải chưa xuất kho
     */
    async cancel_request(lines){
        //for each line, find the product in liability and delete
        //update quantity in inventory
        //update quantity in transport order

        const Inv = this.db.getModel('wh.inventory', this.context);
        const InvLine = this.db.getModel('wh.inventory.line');
        const Unit = this.db.getModel('res.unit');
        const TpLine = this.db.getModel('tp.order.line');
        const TpMap = this.db.getModel('tp.order.wh');
        const LiaLine = this.db.getModel('sale.liability.line');
        const Lia = this.db.getModel('sale.liability', this.context);
        const OrderLine = this.db.getModel('sale.order.line');
        const Notes = this.db.getModel('res.notes', this.context);

        let _client = await this.pool.connect();
        try {
            await _client.query("BEGIN");
            let liability_ids = new Set();
            let inv_ids = new Set();
            let order_id = '';
            for(let line of lines){
                let inv_line = await InvLine.findById(line.id, {_client});
                let lia = await Lia.findOne([['inventory', '=', inv_line.inventory]], {_client});
                if (lia.collected_amount > 0){
                    throw new Error('Công nợ đã thanh toán');
                }
                if (!InvLine.can_cancel(inv_line)){
                    throw new Error('Không thể hủy yêu cầu: Trạng thái không hợp lệ');
                }
                if (inv_line.quantity < line.quantity){
                    throw new Error('Số lượng không hợp lệ');
                }
                order_id = lia.sale_order;
                let tpmap = await TpMap.first([['inventory_line', '=', line.id]]);
                let lia_line, order_line_id;
                if (inv_line.order_line_id){
                    order_line_id = inv_line.order_line_id;
                }else{
                    let order_line = await OrderLine.first([
                        ['product', '=', inv_line.product], 
                        ['unit', '=', inv_line.unit], 
                        ['price', '=', inv_line.price],
                        ['quantity', '>=', inv_line.quantity]
                    ]);
                    order_line_id = order_line.id;
                }
                //trường hợp đặc biệt với các sản phẩm combo và khi xuất kho chọn tách combo
                //thì nhiều dòng trong phiếu xuất kho sẽ tương ứng với 1 dòng trong đơn hàng. Do đó cần tìm theo product_code
                //trong phiếu công nợ sẽ có nhiều dòng cùng order_line_id nhưng product_code khác nhau.
                //nếu làm chuẩn thì phải lấy inv_line.product -> product.code nhưng sẽ tốn thêm 1 query. 
                // Do đó tạm thời lấy theo product_code trong phiếu công nợ.
                if (!line.product_code){
                    throw new Error('Không thể hủy yêu cầu: Dữ liệu không hợp lệ');
                }
                lia_line = await LiaLine.first([
                    ['liability', '=', lia.id], 
                    ['order_line_id', '=', order_line_id],
                    ['code', '=', line.product_code]
                ], {_client});

                if (lia_line){
                    liability_ids.add(lia_line.liability);
                    if (lia_line.quantity > line.quantity){
                        await LiaLine._write({id: lia_line.id, quantity: lia_line.quantity - line.quantity}, {_client});
                    }else{
                        await LiaLine.remove([['id', '=', lia_line.id]], {_client});
                    }
                }

                if (tpmap){
                    //COD thay đổi như thế nào?
                    let tpline = await TpLine.findById(tpmap.torder_line, {_client});
                    if (tpline.quantity > line.quantity){
                        await TpLine._write({id: tpmap.torder_line, quantity: tpline.quantity - line.quantity}, {_client});
                    }else{
                        await TpLine.remove([['id', '=', tpmap.torder_line]], {_client});
                    }
                }

                inv_ids.add(inv_line.inventory);
                //xoa trong phieu xuat
                if (inv_line.quantity == line.quantity){
                    await InvLine.remove([['id', '=', line.id]], {_client});
                }else{
                    let unit = await Unit.findById(inv_line.unit);
                    let quantity = core.utils.round(inv_line.quantity - line.quantity, 2);
                    let qty_base = Unit.to_base_quantity(unit, quantity);
                    await InvLine._write({
                        id: line.id,
                        quantity,
                        qty_base,
                    }, {_client});
                }
            }
            //update cost of lia
            for(let l of Array.from(liability_ids)){
                //chi lay cac dong tuong ung voi san pham de tinh lai gia.
                let lines = await LiaLine.search([['liability', '=', l]], {_client});
                if (!lines.find(ll => ll.order_line_id > 0)){
                    //phiếu này không còn sản phẩm.
                    await Lia.remove([['id', '=', l]], {_client});
                    continue;
                }
                let lia = await Lia.findById(l);
                let order = await this.findById(lia.sale_order);
                //tinh lai chiet khau
                if (order.discount_rate > 0){
                    let product_cost = Lia._calc_cost(lines.filter(l => l.order_line_id > 0));
                    let discount = utils.round(order.discount_rate * product_cost / 100, DISCOUNT_PRECISION);
                    let ck = lines.find(l => l.code == 'CK' && l.name == `Chiết khấu ${order.discount_rate}%`);
                    if (ck){
                        ck.price = -discount;
                        await LiaLine._write(ck, {_client});
                    }
                }
                let cost = Lia._calc_cost(lines);
                if (cost < 0){
                    this.log.error({lines, cost}, "Điều chỉnh amount âm");
                }
                await Lia._write({id: l, amount: cost}, {_client});
            }
            for(let id of Array.from(inv_ids)){
                let inv = await Inv.findById(id, {_client});
                let inv_line_count = await InvLine.count([['inventory', '=', id]], {_client});
                if (inv_line_count == 0){
                    await Lia.remove([['inventory', '=', id]], {_client});
                }
                await Inv._update_status(inv, {_client});
            }
            //log
            this.db.log(this.user.username, 'Điều chỉnh yêu cầu xk', 'sale.order.update-request', {lines});
            await Notes.write({oid: 'sale.order:' + order_id, content: 'Điều chỉnh yêu cầu xuất kho'}, {_client});
            await _client.query("COMMIT");
            _client.emit('committed');
            return;
        } catch(e){
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }
    }

    /**
     * Điều chỉnh đơn hàng ở trạng thái bất kì miễn là chưa yêu cầu xuất kho.
     * @param {*} lines 
     * @returns 
     */
    async modify(order_id, lines){
        const Unit = this.db.getModel('res.unit');
        const LiaLine = this.db.getModel('sale.liability.line');
        const OrderLine = this.db.getModel('sale.order.line');
        const Notes = this.db.getModel('res.notes', this.context);

        let order = await this.findById(order_id);
        const requested = await LiaLine.count_created(order.id)
        for(let line of lines){
            //parse number and round to 2 digits
            let _line = await OrderLine.findById(line.id);
            if (_line.order_id != order_id){
                throw new Error("Invalid data");
            }
            if (_line.status == 9){
                throw new Error('Không thể chỉnh sửa dòng đang tạm giữ hàng');
            }
            line.quantity = utils.round(line.quantity, 2);
            if (line.quantity > _line.quantity){
                throw new Error('Không thể điều chỉnh quá ' + _line.quantity);
            }
            let c = requested.find(l => l.id == line.id);
            if (c && c.quantity > (_line.quantity - line.quantity)){
                throw new Error('Không thể điều chỉnh quá ' + (_line.quantity - c.quantity));
            }
            line.quantity = core.utils.round(_line.quantity - line.quantity, 2);
            let unit = await Unit.findById(_line.unit);
            line.qty_base = Unit.to_base_quantity(unit, line.quantity);
        }

        let _client = await this.pool.connect();
        try {
            await _client.query("BEGIN");
            for(let line of lines){
                await OrderLine._write({id: line.id, quantity: line.quantity, qty_base: line.qty_base}, {_client});
            }
            let receivable = order.total_receivable - order.total_cost + order.discount;
            let current_lines = await OrderLine.search([['order_id', '=', order.id]], {_client});
            //before discount
            let total_cost = this._calc_cost(current_lines);
            if (order.discount_rate){
                order.discount = utils.round(total_cost * order.discount_rate / 100, DISCOUNT_PRECISION);
            }
            if (order.discount > total_cost){
                throw new Error('Giá trị khuyến mại lớn hơn đơn hàng');
            }

            const total_receivable = total_cost + receivable - order.discount;
            let _payment_status = order.payment_status;
            if (total_receivable < 0){
                throw new Error('Tổng tiền sau chiết khấu không thể âm');
            }
            if (order.received >= total_receivable){    
                _payment_status = payment_status.COMPLETED;
            }
            await this._write({
                id: order.id,
                total_cost,
                discount: order.discount,
                total_receivable,
                payment_status: _payment_status,
            }, {_client});

            //log
            this.db.log(this.user.username, 'Điều chỉnh đơn hàng', 'sale.order.modify', {lines, total_receivable, payment_status: _payment_status});
            await Notes.write({oid: 'sale.order:' + order.id, content: 'Điều chỉnh đơn hàng'}, {_client});
            await _client.query("COMMIT");
            _client.emit('committed');
            return;
        } catch(e){
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }
    }

    async _import(args){
        if (Array.isArray(args)){
            if (args.length > 0){
                const Product = this.db.getModel('product');
                const Unit = this.db.getModel('res.unit');
                let first = args[0];
                if (first.id){
                    throw new Error('Update import is not supported');
                }
                first.lines = [];
                for(const row of args){
                    if (!row.line) continue;
                    if (row.line.product_code && !row.line.product){
                        const product = await Product.findOne([['code', '=', row.line.product_code]]);
                        row.line.product = product.id;
                    }
                    if (row.line.unit_code){
                        const unit = await Unit.findOne([['code', '=', row.line.unit_code]]);
                        row.line.unit = unit.id;
                    }
                    first.lines.push(row.line);
                }
                delete first.line;
                return this.write(first);
            }
        }else{
            return this._import([args]);
        }
    }
}

module.exports = SaleOrder;
