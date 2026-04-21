const core = require('template-core');
const { DATATYPES, Model } = core.models;
const numeral = require('numeral');

const auth = require('../auth');
const moment = require('moment');
const required = true;

const status = {
    RETURNED: 1,
    RECEIVED: 10,
    REQUESTED: 20,
    ACCEPTED: 30,
    CANCELED: 2,
    _properties: {
        1: { text: 'Đã trả' },
        10: { text: 'Đã nhập hàng' },
        20: { text: 'Đã gửi Y/C nhập kho' },
        30: { text: 'Đã duyệt' },
        2: { text: 'Hủy' },
    }
}

const STATUS_FLOW = [
    {from: status.RETURNED, to: status.ACCEPTED, perm: auth.RETURN_APPROVE, name: 'Duyệt đơn'},
    {from: status.ACCEPTED, to: status.REQUESTED, perm: auth.MANAGE, name: "Yêu cầu nhập kho"},
    {from: status.REQUESTED, to: status.RECEIVED, perm: auth.MANAGE, name: "Nhập kho"},
    {from: status.ACCEPTED, to: status.CANCELED, perm: auth.MANAGE, name: "Hủy"},
    {from: status.REQUESTED, to: status.CANCELED, perm: auth.MANAGE, name: "Hủy"},
    {from: status.RETURNED, to: status.CANCELED, perm: auth.MANAGE, name: "Hủy"},
]

class SaleOrderReturn extends Model {
    constructor(db) {
        super("sale_order_return", {
            id: { pk: true, datatype: "serial", label: 'ID' },
            code: { datatype: DATATYPES.SHORT_STRING, required, label: "Mã" },
            order_id: { datatype: DATATYPES.INTEGER, relationship: { model: 'sale.order', ondelete: "CASCADE" } },
            amount: { datatype: DATATYPES.FLOAT, label: 'Giá trị trả lại' },
            order_code: { datatype: DATATYPES.STRING, required, label: 'Mã đơn hàng' },
            created_by: { datatype: DATATYPES.STRING, required, label: 'Người tạo' },
            status: { datatype: DATATYPES.SMALLINT, required, label: 'Trạng thái', default: 1 },
            notes: { datatype: DATATYPES.STRING, label: 'Ghi chú' },
            shipping_name: { datatype: DATATYPES.STRING, label: 'Khách hàng' },
            shipping_mobile: { datatype: DATATYPES.STRING, label: 'Điện thoại khách hàng' },
            shipping_notes: { datatype: DATATYPES.STRING, label: 'Ghi chú giá trị' },
            paid: { datatype: DATATYPES.FLOAT, label: 'Giá trị đã trả lại' },
            subtract_amount: { datatype: DATATYPES.FLOAT, label: 'Trừ vào công nợ', default: 0 },
            to_inv: { datatype: DATATYPES.INTEGER, label: 'Yêu cầu nhập kho', default: 0 },
            inventory: { datatype: DATATYPES.INTEGER, label: 'Phiếu xuất kho', required },
            discount: { datatype: DATATYPES.FLOAT, label: 'Giá trị KM', default: 0},
            customer: {datatype: DATATYPES.INTEGER, label: "Khách hàng", relationship: {model: 'wh.customer'}},
            effective_date: {datatype: DATATYPES.TIMESTAMPTZ, label: "Ngày trả hàng", required, default: "'1970-01-01'"},
        }, db);
        this.status = status;
        this.fields.status.options = this.statuses();
    }

    /**
     * Cập nhật customer sau khi thêm trường.
     * update sale_order_return set customer = o.customer from (select customer, id from sale_order) as o where o.id = sale_order_return.order_id;
     */

    /**
     * 
     * @returns 
     */
    permissions() {
        return {
            read: auth.VIEW_ORDER.id,
            get_unpaid: auth.VIEW_ORDER.id,
            write: auth.CREATE_ORDER.id,
            create_request: auth.MANAGE.id,
            cancel: auth.MANAGE.id,
            delete: auth.MANAGE.id,
            update_status: true,
        }
    }

    statuses() {
        return Object.keys(status._properties).map(s => {
            return {
                id: s, text: status._properties[s].text
            }
        })
    }

    async get_unpaid(customer, owner) {
        let r = await this.pool.query({
            text: `select r.* 
            FROM sale_order_return r
            LEFT JOIN sale_order o ON r.order_id = o.id
            WHERE o.customer = $1 AND r.status <> $2 AND r.paid < r.amount AND r.paid >= 0 AND o.owner = $3
            ORDER BY r.id ASC`,
            values: [customer, status.CANCELED, owner]
        });
        return r.rows;
    }

    async _read_for_print(domains, options) {
        options = options || {};
        if (!options.joins) {
            options.joins = [];
        }

        if (!options.fields) {
            options.fields = [];
        }

        options.joins.push({ to: 'sale.order', by: 'order_id', column: 'id', as: 'sale_order' });
        options.joins.push({ to: 'res.address', by: 'sale_order.shipping_address', column: 'id', as: 'res_address' });
        options.fields.push('sale_order_return.*');
        options.fields.push('sale_order.shipping_address');
        options.fields.push('sale_order.discount_rate');
        options.fields.push('res_address.province');
        options.fields.push('res_address.district');
        options.fields.push('res_address.ward');
        options.fields.push('res_address.line1');
        let records = await this.read(domains, options);
        const OrderReturnLine = this.db.getModel("sale.order.return.line", this.context);
        const OrderReturnFee = this.db.getModel("sale.order.return.fee", this.context);
        for (let record of records) {
            options.fields = [];
            options.joins = [];
            record.status_text = status._properties[record.status].text;
            record.address_text = record.res_address_line1 + ', ';
            record.address_text += record.res_address_ward + ', ';
            record.address_text += record.res_address_district + ', ';
            record.address_text += record.res_address_province;
            options.joins.push({ to: 'product', by: 'product', column: 'id', as: 'product' });
            options.joins.push({ to: 'res.unit', by: 'unit', as: 'product_unit' });
            options.fields = [];
            options.fields.push('sale_order_return_line.*');
            options.fields.push('product.name');
            options.fields.push('product.code');
            options.fields.push('product_unit.display_name');
            let lines = await OrderReturnLine.read([['order_return_id', '=', record.id]], options);
            record.lines = lines;
            let fee = await OrderReturnFee.read([['order_return_id', '=', record.id]]);
            record.fee_ck = [];
            record.fee_tk = [];
            for (let f of fee) {
                if (f.category == 'TH-TK00001') {
                    record.fee_tk.push(f);
                } else {
                    record.fee_ck.push(f);
                }
            }
            for (let c of record.fee_ck) {
                c.amount *= -1;
            }
        }
        return records;
    }

    async search(domains, options) {
        options = options || {};
        let search_by_product = domains.find(d => d[0] == 'product');
        if (search_by_product) {
            if (!options.joins) {
                options.joins = [];
            }
            options.distinct_on = 'sale_order_return.id';
            options.joins.push({ to: 'sale.order.return.line', by: 'id', column: 'order_return_id', as: 'line' });
            options.joins.push({ to: 'product', by: 'line.product', column: 'id', as: 'product' });
            domains.push('|');
            domains.push(['product.code', 'ilike', search_by_product[2]])
            domains.push(['product.name', 'ilike', search_by_product[2]])
            domains.push(['line.quantity_return', '<>', 0])
            domains.splice(domains.indexOf(search_by_product), 1);
        }
        let records = await super.search(domains, options);
        for (let record of records) {
            if (record.status) {
                record.status_text = status._properties[record.status].text;
            }
        }
        return records;
    }

    async read(domains, options){
        let records = await this.search(domains, options);
        const Line = this.db.getModel('sale.order.return.line');
        const Sale = this.db.getModel('sale.order');
        const Inv = this.db.getModel('wh.inventory');
        const Fee = this.db.getModel('sale.order.return.fee');
        for(let record of records){
            //read lines.
            let lines = await Line.search([['order_return_id', '=', record.id]], {
                includes: ['product', 'unit'],
                joins: [
                    {to: 'wh.inventory.line', as: 'invl', by: 'inventory_line_id'}
                ],
                fields: ['*', 'product.code', 'product.name', 'unit.display_name', 'invl.issue_code']
            });

            record.lines = lines;
            record.sale_order = await Sale.findById(record.order_id);
            record.inventory = await Inv.findById(record.inventory);
            record.fee = await Fee.search([['order_return_id', '=', record.id]]);
            //read fee
        }
        return records;
    }

    async write(data, options) {
        const Line = this.db.getModel('sale.order.return.line', this.context);
        const Sequence = this.db.getModel('res.sequence', this.context);
        const SaleLia = this.db.getModel('sale.liability');
        const SaleLiaLine = this.db.getModel('sale.liability.line');
        const Order = this.db.getModel('sale.order', this.context);
        const Payment = this.db.getModel('lia.customer.payment');
        const PaymentDetail = this.db.getModel('lia.customer.payment_detail');
        const History = this.db.getModel('sale.order.history');
        const Notes = this.db.getModel('res.notes', this.context);
        const InvLine = this.db.getModel('wh.inventory.line');
        let lines = data.lines;
        if (!data.paid) data.paid = 0;
        data.amount = core.utils.round(data.amount, 2);
        data.paid = core.utils.round(data.paid, 2);

        //TODO
        //hiện đã thêm trường inventory_line_id vào trong dòng trả hàng để
        //biết chính xác trả cho dòng nào trong phiếu xuất.
        //nhưng vì các đơn cũ không có thông tin này, nên chưa thể cấu hình
        //để check logic dựa trên line_id.

        //đợi thêm 1 thời gian nữa, sau khi các đơn trả đều có thông tin
        //thì sẽ switch cơ chế.

        if (!lines) {
            let order = await super.write(data);
            if (order.meta.row_count > 0) {
                this.db.log(this.user.username, order.meta.is_update ? 'cập nhật' : 'tạo mới', 'sale.order.return', data, order.id);
            }
            return order;
        } else {
            if (data.id) {
                //dot not allow to edit
                throw new Error("cannot edit");
            }
            let temps = await Line.search([['order_id', '=', data.order_id], ['inventory', '=', data.inventory], ['o.status', '<>', 2]],
            {
                fields: ['sale_order_return_line.*', 'o.status'],
                joins: [
                {to: 'sale.order.return', by: 'order_return_id', as: 'o'},
                ],
            });

            //lấy dòng đã xuất kho hoặc đã nhận
            //dùng để tính tổng số lượng sản phẩm có thể trả.
            const inv_lines = await InvLine.search([['inventory', '=', data.inventory], ['status', 'IN', [2,3]]]);
            let returned = {}, returning = {};
            for(let row of temps){
                let key = `${row.product}-${row.price}`;
                if (!returned[key]){ returned[key] = 0 }
                returned[key] += row.quantity_return;
            }
            for(let line of lines){
                if (line.quantity_return > line.quantity || line.quantity_return <= 0){
                    throw new Error('Invalid quantity_return')
                }
                let key = `${line.product}-${line.price}`;
                if (!returning[key]){
                    returning[key] = {
                        quantity: 0, quantity_return: 0
                    }
                }
                returning[key].quantity_return += line.quantity_return;
            }
            for(let line of inv_lines){
                if (line.discount == null){
                    line.discount = 0;
                }
                let key = `${line.product}-${line.price}`;
                if (!returning[key]){
                    continue;
                }
                returning[key].quantity += line.quantity;
            }
            for(let key of Object.keys(returning)){
                if (returning[key].quantity_return + returned[key] > returning[key].quantity){
                    throw new Error('Invalid quantity_return')
                }
            }
            
            if (data.effective_date){
                if (!this._user_can(auth.RETURN_SELECT_DATE)){
                    throw new Error('Bạn không được chọn ngày trả');
                }
            }else{
                data.effective_date = new Date();
            }

            if (moment(data.effective_date).isAfter(moment())){
                throw new Error('Không thể chọn ngày trả trong tương lai');
            }

            let _client = await this.pool.connect();
            const sale_order = await Order.findById(data.order_id);
            data.customer = sale_order.customer;
            try {
                //start transaction
                await _client.query("BEGIN");
                let sequence = await Sequence.findById('sale.order.return.seq');
                data.code = await Sequence.generate(sequence, data);
                data.created_by = this.user.username;
                data.subtract_amount = 0;
                let order_return = await super.write(data, { _client });

                for (let line of lines) {
                    delete line.updated_at;
                    delete line.created_at;
                    delete line.id;
                    line.order_return_id = order_return.id;
                    await Line.write(line, { _client });
                }

                if (data.fee) {
                    const Fee = this.db.getModel('sale.order.return.fee');
                    let db_fee = await Fee.search([['order_return_id', '=', order_return.id]]);
                    for (let r of db_fee) {
                        if (!data.fee.find(re => re.id == r.id)) {
                            await Fee.remove([['id', '=', r.id]], { _client });
                        }
                    }

                    for (let r of data.fee) {
                        r.order_return_id = order_return.id;
                        await Fee.write(r, { _client });
                    }
                }

                //tao phieu thanh toan va doi tru cong no.
                if (data.paid > 0) {
                    let p = await Payment.write({
                        customer: sale_order.customer,
                        amount: -data.paid,
                        value: 0,
                        payment_method: -1,
                        notes: 'Thanh toán trả hàng',
                        deleted: false,
                        effective_date: new Date(),
                        payment_type: 'TH',
                        owner: sale_order.owner,
                    }, { _client });
                    await PaymentDetail.write({
                        payment: p.id, 
                        amount: -data.paid, 
                        order_id: 0, //day la phieu tra hang chu khong phai don hang.
                        sale_liability: 0,
                        reference: data.code
                    }, {_client});
                }
                if (data.amount > data.paid) {
                    //from data.amount and data.paid
                    let remain = data.amount - data.paid;
                    let lia = await SaleLia.first([['inventory', '=', data.inventory]]);
                    let can_be_use = Math.min(remain, core.utils.round(lia.amount - lia.collected_amount, 2));
                    if (can_be_use > 0) {
                        await History.write({
                            order_id: data.order_id,
                            category: 'order.return',
                            action: 'Trả hàng trị giá ' + numeral(can_be_use).format('0,0.00') + '₫',
                            who: this.user.username,
                            info: {amount: can_be_use, notes: data.code}
                        }, {_client});
                        await Order._increase_receivable(_client, data.order_id, -can_be_use);
                        await SaleLia._increase_payment(_client, lia.id, can_be_use);
                        //Giảm trừ số phải thu của công nợ.
                        //await SaleLia._increase_amount(_client, lia.id, -can_be_use);
                        //lưu thêm 1 dòng để ghi lại việc trả hàng.
                        // await SaleLiaLine.write({
                        //     liability: lia.id,
                        //     code: data.code,
                        //     name: 'Trả hàng',
                        //     quantity: 1,
                        //     price: -can_be_use,
                        //     discount: 0,
                        //     discount_rate: 0,
                        //     vat: 0,
                        //     owner: lia.owner,
                        //     unit: 'Unit',
                        // }, {_client});
                        await super.write({
                            id: order_return.id,
                            paid: data.paid + can_be_use,
                            subtract_amount: can_be_use,
                        }, { _client });
                    }else{
                        await History.write({
                            order_id: data.order_id,
                            category: 'order.return',
                            action: 'Trả hàng. Đã cập nhật công nợ: ' + numeral(remain).format('0,0.00') + '₫',
                            who: this.user.username,
                            info: {notes: data.code}
                        }, {_client});
                    }
                }else{
                    await History.write({
                        order_id: data.order_id,
                        category: 'order.return',
                        action: 'Trả hàng. Đã trả tiền: ' + numeral(data.amount).format('0,0.00') + '₫',
                        who: this.user.username,
                        info: {notes: data.code}
                    }, {_client});
                }
                await Notes.write({
                    oid: 'sale.order.return:' + order_return.id,
                    content: 'Cập nhật trạng thái:  ' + status._properties[status.RETURNED].text
                }, {_client});
                
                await _client.query("COMMIT");
                _client.emit('committed');
                if (order_return.meta.row_count > 0) {
                    this.db.log(this.user.username, order_return.meta.is_update ? 'cập nhật' : 'tạo mới', 'sale.order.return', data, order_return.id);
                }
                return order_return;
            } catch (e) {
                await _client.query("ROLLBACK");
                throw e;
            } finally {
                _client.release();
            }
        }
    }

    async cancel(id) {
        const SaleLia = this.db.getModel('sale.liability');
        const Order = this.db.getModel('sale.order', this.context);
        const Notes = this.db.getModel("res.notes", this.context);

        let order_return = await this.findById(id);
        const flow = STATUS_FLOW.find(s => s.to == status.CANCELED && s.from == order_return.status);
        if (!flow){
            throw new Error("Không được phép hủy");
        }

        let _client = await this.pool.connect();
        try {
            //start transaction
            await _client.query("BEGIN");
            
            await super.write({
                id,
                status: status.CANCELED
            }, { _client });

            if (order_return.subtract_amount > 0){
                let lia = await SaleLia.first([['inventory', '=', order_return.inventory]]);
                //tăng lại giá trị phải thu của đơn hàng
                //vì khi trả hàng thì giảm giá trị phải thu.
                //trước đây là thay đổi số tiền đã thu.
                await Order._increase_receivable(_client, order_return.order_id, order_return.subtract_amount);
                await SaleLia._increase_payment(_client, lia.id, -order_return.subtract_amount);
            }
            await Notes.write({
                oid: 'sale.order.return:' + order_return.id,
                content: 'Cập nhật trạng thái: ' + status._properties[status.CANCELED].text
            }, {_client});

            await _client.query("COMMIT");
            _client.emit('committed');
            this.db.log(this.user.username, 'Hủy trả hàng', 'sale.order.return', {id, subtract_amount: order_return.subtract_amount}, order_return.id);
            return order_return;
        } catch (e) {
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }
    }

    async update_status(id, status) {
        const order = await this.findById(id);
        const flow = STATUS_FLOW.find(s => s.to == status && s.from == order.status);
        if (!flow || !this._user_can(flow.perm)){
            throw new Error("Không được phép " + (flow ? flow.name : "chuyển trạng thái"));
        }
        const Notes = this.db.getModel("res.notes", this.context);
        await Notes.write({
            oid: 'sale.order.return:' + order.id,
            content: 'Cập nhật: ' + flow.name
        });
        return this._write({
            id,
            status: status
        });
    }

    async create_request(id, opts, to_inv) {
        opts = opts || {};
        const Inventory = this.db.getModel('wh.inventory', this.context);
        const Order = this.db.getModel("sale.order", this.context);
        const TpOrder = this.db.getModel("tp.order", this.context);
        const Warehouse = this.db.getModel("wh.warehouse", this.context);
        const OrderInv = this.db.getModel("sale.order.return.inventory", this.context);
        const OrderReturnLine = this.db.getModel("sale.order.return.line", this.context);
        const Notes = this.db.getModel("res.notes", this.context);

        let blackhole = await Warehouse.search([['type', '=', 'blackhole']]);
        if (blackhole.length) {
            blackhole = blackhole[0].id;
        } else {
            blackhole = 0;
        }
        const order = await this.findById(id);

        const flow = STATUS_FLOW.find(s => s.to == status.REQUESTED && s.from == order.status);
        if (!flow){
            throw new Error("Không được phép yêu cầu nhập kho");
        }

        if (order.to_inv) {
            throw new Error('Đơn trả đã tạo yêu cầu nhập kho');
        }

        const real_order = await Order.findById(order.order_id);
        const real_order_line = await OrderReturnLine.read([['order_return_id', '=', id]]);

        let supplier_id = 1;

        let _client = opts._client || (await this.pool.connect());
        try {
            await _client.query("BEGIN");

            let inv = await Inventory.write({
                owner: real_order.owner,
                reference: real_order.code,
                notes: order.notes,
                destination: opts.destination,
                source: blackhole,
                supplier: supplier_id,
                lines: real_order_line.map(l => {
                    return { status: 1, product: l.product, unit: l.unit, quantity: l.quantity_return, price: l.price }
                }),
                type: 12,
                carrier: { "driver": "", "phone": "" },
                buyer: {
                    party: "",
                    phone: real_order.shipping_mobile,
                    customer: real_order.customer,
                    shipto: real_order.shipping_address
                },
                operation: Inventory.operations.RECEIVE.id,
                planned_date: real_order.expected_delivery,
                meta: {
                    sale_order_return: {
                        id,
                        code: order.code
                    }
                }
            }, { _client });

            await OrderInv.write({ id, inventory: inv.id }, { _client });

            if (opts.create_tporder) {
                const InvLine = this.db.getModel('wh.inventory.line', this.context);
                const SaleTpOrder = this.db.getModel('sale.order.return.tp.order');
                const inv_lines = await InvLine.search([['inventory', '=', inv.id]],
                    {
                        includes: ['product', 'unit'],
                        fields: ['wh_inventory_line.*', 'product.name', 'product.code', 'id.quantity', 'unit.display_name'],
                        joins: [
                            { to: 'tp.order.wh', by: 'id', column: 'inventory_line' }
                        ],
                        _client,
                    });

                const destination = await Warehouse.findById(opts.destination);
                //neu la xuat ban thi lay dia chi o ben khach hang
                let lines = inv_lines.filter(l => l.status == 1).map(l => {
                    return {
                        quantity: l.quantity,
                        price: l.price,
                        product: l.product_name + ` (${l.unit_display_name})`,
                        product_code: l.product_code,
                        wh_sources: [{ id: l.id, quantity: l.quantity }],
                        weight: 0,
                        size_h: 0,
                        size_w: 0,
                        size_d: 0,
                    }
                });

                let tpo = await TpOrder.write({
                    pickup: opts.address,
                    drop_point: destination.address,
                    reference: real_order.code,
                    planned_date: real_order.expected_delivery,
                    planned_time: '',
                    notes: order.notes,
                    receiver_name: real_order.shipping_name,
                    receiver_phone: real_order.shipping_mobile,
                    owner: real_order.owner,
                    is_cod: false,
                    cod_amount: 0,
                    lines
                }, { _client });
                //map
                await SaleTpOrder.write({ id: tpo.id, order_return_id: order.id }, { _client });
            }

            await this._write({
                id: order.id,
                to_inv,
                status: status.REQUESTED,
            });
            await Notes.write({
                oid: 'sale.order.return:' + order.id,
                content: 'Cập nhật trạng thái: ' + status._properties[status.REQUESTED].text
            }, {_client});

            await _client.query("COMMIT");
            _client.emit('committed');
            return order;
        } catch (e) {
            this.log.error({err: e.message}, 'sale.order.return create transaction failed');
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            if (!opts._client) {
                _client.release();
            }
        }
    }
}

module.exports = SaleOrderReturn;
