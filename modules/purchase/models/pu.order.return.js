const core = require('template-core');
const { DATATYPES, Model } = core.models;
const {prepare_lines, round} = core.utils;

const auth = require('../auth');
const required = true;

const status = {
    DRAFT: 1,
    RETURNED: 5,
    RECEIVED: 10,
    REQUESTED: 20,
    CANCELED: 2,
    _properties: {
        1: { text: 'Mới' },
        5: { text: 'Đã trả' },
        10: { text: 'Đã xuất kho' },
        20: { text: 'Đã gửi Y/C xuất kho' },
        2: { text: 'Hủy' },
    }
}
const status_flow = [
    //nominal flow
    {from: status.DRAFT, to: status.RETURNED, perm: auth.RT_CREATE},
    {from: status.RETURNED, to: status.REQUESTED, perm: auth.RT_CREATE},
    {from: status.REQUESTED, to: status.RECEIVED, perm: auth.RT_CREATE},
    //to canceled
    {from: status.DRAFT, to: status.CANCELED, perm: auth.RT_CANCEL},
    {from: status.REQUESTED, to: status.CANCELED, perm: auth.RT_CANCEL},
    {from: status.RECEIVED, to: status.CANCELED, perm: auth.RT_CANCEL},
    {from: status.RETURNED, to: status.CANCELED, perm: auth.RT_CANCEL},
    //manual flow
]

class PurchaseOrderReturn extends Model {
    constructor(db) {
        super("pu_order_return", {
            id: { pk: true, datatype: "serial", label: 'ID' },
            code: { datatype: DATATYPES.SHORT_STRING, required, label: "Mã" },
            order_id: { datatype: DATATYPES.INTEGER, relationship: { model: 'pu.order', ondelete: "CASCADE" } },
            amount: { datatype: DATATYPES.FLOAT, label: 'Số tiền cần thu' },
            order_code: { datatype: DATATYPES.STRING, required, label: 'Mã đơn hàng' },
            created_by: { datatype: DATATYPES.STRING, required, label: 'Người tạo' },
            status: { datatype: DATATYPES.SMALLINT, required, label: 'Trạng thái', default: 1 },
            notes: { datatype: DATATYPES.STRING, label: 'Ghi chú' },
            supplier: { datatype: DATATYPES.INTEGER, label: 'Nhà cung cấp', relationship: { model: 'product.supplier', ondelete: "CASCADE" } },
            owner: { datatype: DATATYPES.INTEGER, label: 'Chủ hàng', relationship: { model: 'wh.storer', ondelete: "CASCADE" } },
            shipping_notes: { datatype: DATATYPES.STRING, label: 'Ghi chú đơn mua' },
            paid: { datatype: DATATYPES.FLOAT, label: 'Số tiền đã thu' },
            to_inv: { datatype: DATATYPES.INTEGER, label: 'Yêu cầu xuất', default: 0 },
            inventory: { datatype: DATATYPES.INTEGER, label: 'Phiếu nhập kho', required },
            subtract_amount: { datatype: DATATYPES.FLOAT, label: 'Trừ vào công nợ', default: 0 },
        }, db);
        this.status = status;
        this.fields.status.options = this.statuses();
    }

    permissions() {
        return {
            read: auth.VIEW_ORDER.id,
            write: auth.CREATE_ORDER.id,
            create_request: auth.MANAGE.id,
            get_unpaid: auth.VIEW_ORDER,
            lines_to_return:  auth.RT_CREATE,
            set_status: true, //set_status will check permission itself.
        }
    }

    statuses() {
        return Object.keys(status._properties).map(s => {
            return {
                id: s, text: status._properties[s].text
            }
        })
    }

    async get_unpaid(supplier, owner) {
        let r = await this.pool.query({
            text: `select r.* 
            FROM ${this.tableName} r
            WHERE r.supplier = $1 AND r.status > 2 AND r.paid < r.amount AND r.paid >= 0 AND r.owner = $2
            ORDER BY r.id ASC`,
            values: [supplier, owner]
        });
        return r.rows;
    }

    async remove(domains) {
        try {
            let records = await super.search(domains, { fields: ['id', 'status'] });
            let check_status = records.filter(i => i.status != this.status.DRAFT);
            if (check_status.length > 0) {
                throw new Error('Chỉ xóa được những đơn ở trạng thái mới');
            }
            let rs = await super.remove(domains);
            return rs;
        } catch (e) {
            throw e;
        }
    }
    async _increase_payment(client, id, amount){
        amount = round(amount, 2);
        if (amount == 0) return null;
        let rs = await client.query({
            text: `UPDATE ${this.tableName} SET paid=paid+$2 WHERE id=$1 RETURNING paid, amount`,
            values: [id, amount]
        })
        let row = rs.rows[0];
        if (row.paid < 0 || row.paid > row.amount){
            throw new Error('Invalid payment');
        }
        return row;
    }
    async _make_payment(order, _client){
        const Payment = this.db.getModel('lia.supplier.payment', this.context);
        const Detail = this.db.getModel('lia.supplier.payment_detail');
        let rs = await Payment.write({
            amount: -order.paid,
            owner: order.owner,
            supplier: order.supplier,
            payment_method: -1,
            notes: 'Thanh toán ngay khi trả hàng: ' + order.code,
            effective_date: new Date(),
            value: 0,
            deleted: false,
            payment_type: "TH",
        }, {_client});
        await Detail.write({
            payment: rs.id, 
            amount: order.paid, 
            order_id: 0, //day la phieu tra hang chu khong phai don hang.
            liability: 0,
            reference: order.code,
            obj_class: 'pu.order.return',
            obj_id: order.id,
        }, {_client});
        return rs;
    }
    async _write_note(id, content, client){
        let Notes = this.db.getModel('res.notes', this.context);
        return await Notes.write({
            oid: 'pu.order.return:' + id,
            content,
        }, {_client: client});
    }
    async cancel(id) {
        const Lia = this.db.getModel('pu.liability', this.context);
        let order = await this.findById(id);
        let _client = await this.pool.connect();
        try {
            //start transaction
            await _client.query("BEGIN");
            await super.write({
                id,
                status: status.CANCELED
            }, { _client });

            if (order.subtract_amount > 0){
                let lia = await Lia.first([['inventory', '=', order.inventory]]);
                await Lia._increase_payment(_client, lia.id, -order.subtract_amount);
            }

            await this._write_note(id, `Cập nhật trạng thái: ${status._properties[status.CANCELED].text}`, _client)

            await _client.query("COMMIT");
            _client.emit('committed');
            this.db.log(this.user.username, 'Hủy trả hàng', 'pu.order.return', {id, subtract_amount: order.subtract_amount}, order.id);
            return order;
        } catch (e) {
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }
    }
    async set_status(id, target){
        if (typeof target == 'string'){
            target = status[target.toUpperCase()];
        }
        if (target == status.CANCELED){
            return this.cancel(id);
        }
        let order = await this.findById(id);
        //this status checking is not 100% guaranted correct because of race condition.
        let flow = status_flow.find(s => s.from == order.status && s.to == target);
        if (flow) {
            if (!this._user_can(flow.perm)){
                throw new Error('Bạn không được phép thực hiện');
            }
            let _target = status._properties[target];
            let _client = await this.pool.connect();
            try {
                //start transaction
                await _client.query("BEGIN");
                await super.write({
                    id,
                    status: target
                }, {_client});

                await this._write_note(id, `Cập nhật trạng thái: ${_target.text}`, _client);
                
                if (target == status.RETURNED ){
                    if (order.paid > 0){
                        await this._make_payment(order, _client);
                    }
                    //doi tru cong no.
                    if (order.amount > order.paid) {
                        const PuLia = this.db.getModel('pu.liability', this.context);
                        let remain = order.amount - order.paid;
                        let lia = await PuLia.first([['inventory', '=', order.inventory]]);
                        if (lia){
                            let can_be_use = Math.min(remain, lia.amount - lia.paid_amount);
                            if (can_be_use > 0) {
                                await PuLia._increase_payment(_client, lia.id, can_be_use);
                                await super.write({
                                    id: order.id,
                                    paid: order.paid + can_be_use,
                                    subtract_amount: can_be_use,
                                }, { _client });
                            }
                        }
                    }
                }
                await _client.query("COMMIT");
                _client.emit('committed');
                this.db.log(this.user.username, 'Cập nhật trạng thái ' + _target.text, 'pu.order.return.status', {id, from: order.status, to: target}, id);
                return order;
            } catch (e) {
                await _client.query("ROLLBACK");
                throw e;
            } finally {
                _client.release();
            }
        } else {
            throw new Error("Không thể thay đổi trạng thái.")
        }
    }

    async _read_for_print(domains, options) {
        options = options || {};
        if (!options.joins) {
            options.joins = [];
        }

        if (!options.fields) {
            options.fields = [];
        }

        if (!options.includes) {
            options.includes = [];
        }

        options.joins.push({ to: 'user', by: 'created_by', column: 'username', as: 'user_account' });
        options.includes = ['owner', 'supplier'];
        options.fields.push('pu_order_return.*');
        options.fields.push('supplier.name');
        options.fields.push('supplier.phone');
        options.fields.push('supplier.address');
        options.fields.push('owner.name');
        options.fields.push('user_account.name');
        let records = await this.read(domains, options);

        const PuOrderReturnLine = this.db.getModel("pu.order.return.line", this.context);
        const PuOrderReturnFee = this.db.getModel("pu.order.return.fee", this.context);
        const Address = this.db.getModel('res.address');
        for (let record of records) {
            options.fields = [];
            options.joins = [];
            options.includes = [];
            record.status_text = status._properties[record.status].text;
            record.address_text = '';
            if (record.supplier_address) {
                let address = await Address.findById(record.supplier_address);
                record.address_text = address.line1 + ', ';
                record.address_text += address.ward + ', ';
                record.address_text += address.district + ', ';
                record.address_text += address.province;
            }
            options.joins.push({ to: 'product', by: 'product', column: 'id', as: 'product' });
            options.joins.push({ to: 'res.unit', by: 'unit', as: 'product_unit' });
            options.fields.push('pu_order_return_line.*');
            options.fields.push('product.name');
            options.fields.push('product.code');
            options.fields.push('product_unit.display_name');
            let lines = await PuOrderReturnLine.read([['order_return_id', '=', record.id], ['quantity_return', '<>', 0]], options);
            record.lines = lines;
            let fee = await PuOrderReturnFee.read([['order_return_id', '=', record.id]]);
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
            options.distinct_on = 'pu_order_return.id';
            options.joins.push({ to: 'pu.order.return.line', by: 'id', column: 'order_return_id', as: 'line' });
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
    async count_returned(inv) {
        let sql = `SELECT line.id, COALESCE(SUM(rl.quantity_return), 0) as quantity,
            line.quantity as max,
            line.unit
        FROM wh_inventory_line line
        LEFT JOIN 
        (SELECT * FROM pu_order_return_line t JOIN pu_order_return r ON r.id = t.order_return_id WHERE r.status > 2 AND r.inventory=$1) as rl
        ON rl.line = line.id
        WHERE line.inventory=$1
        GROUP BY line.id`;
        let rs = await this.pool.query({
            text: sql,
            values: [inv]
        });
        return rs.rows;
    }
    async lines_to_return(inv, order) {
        const InvLine = this.db.getModel('wh.inventory.line');
        let lines = await InvLine.search([['inventory', '=', inv]], {
            includes: ['product', 'unit'],
            fields: ['*', 'product.code', 'product.name', 'unit.display_name', 'product.purchasable']
        });
        let returned = await this.count_returned(inv);
        for (let line of lines) {
            line.quantity_return = '';
            line.discount = line.discount || 0;
            line.discount_rate = line.discount_rate || 0;
            line.vat = line.vat || 0;
            let rt = returned.find(l => l.id == line.id);
            if (rt) {
                line.qty_returned = rt.quantity;
                line.qty_max = rt.max
            } else {
                line.qty_returned = 0;
                line.qty_max = line.quantity;
            }
            //the id is inventory id. must delete it because will post it later with id as return line id.
            line.line = line.id;
            delete line.id;
        }
        return lines.filter(l => l.qty_max > l.qty_returned);
    }
    async write(data, options) {
        try{
            const Line = this.db.getModel('pu.order.return.line', this.context);
            const Sequence = this.db.getModel('res.sequence', this.context);
            const PurchaseOrder = this.db.getModel('pu.order', this.context);

            let current_lines = []
            if (data.id) {
                delete data.code;
                delete data.created_by;
                let o = await this.findById(data.id);
                if (o.status != status.DRAFT) {
                    throw new Error('Không thể cập nhật ở trạng thái hiện tại');
                }
                current_lines = await Line.search([['order_return_id', '=', data.id]]);
            } else {
                data.code = await Sequence.gen('pu.order.return.seq', data);
                data.created_by = this.user.username;
            }
            let lines = data.lines.filter(l => l.quantity > 0 && l.quantity_return > 0);
            let {to_remove} = prepare_lines(lines, current_lines);

            //validate lines.
            let returned_lines = await this.count_returned(data.inventory);
            for(let line of lines){
                let rl = returned_lines.find(l => l.id == line.line);
                if (!rl){
                    throw new Error('Invalid line');
                }
                if (line.quantity_return + rl.quantity > rl.qty_max){
                    throw new Error('Số lượng trả lại vượt quá số lượng gốc');
                }
                if (line.unit != rl.unit){
                    throw new Error('Sai đơn vị tính');
                }
            }
            let sub_total = lines.reduce((prev, item) => {
                if (item.discount_rate > 0){
                    item.discount = round(item.discount_rate * item.price / 100, 2);
                }
                return prev + (item.quantity_return * (item.price - item.discount) * (1 + item.vat / 100));
            }, 0)
            let sub_thu = data.fee.filter(fee => fee.category == 'TH-TK00001').reduce((prev, item) => {
                return prev + item.amount;
            }, 0);
            let sub_chi = data.fee.filter(fee => fee.category == 'TH-CK00001').reduce((prev, item) => {
                return prev + item.amount;
            }, 0);
            data.amount = round(sub_total + sub_thu - sub_chi, 2);

            let po = await PurchaseOrder.findById(data.order_id);
            //TODO
            // + check has owner permission
            // + check inventory
            data.owner = po.owner;
            data.supplier = po.supplier;
            //old code compatible. should be removed.
            data.order_code = po.code;


            let _client = await this.pool.connect();
            try {
                //start transaction
                await _client.query("BEGIN");
                let order = await super.write(data, { _client });
                for(let line of to_remove){
                    await Line.remove([['id', '=', line]], {_client});
                }
                for(let line of lines){
                    line.order_return_id = order.id;
                    line.owner = data.owner;
                    line.order_id = data.order_id;//might remove this
                    await Line.write(line, {_client});
                }
                if (data.fee) {
                    const Fee = this.db.getModel('pu.order.return.fee');
                    let db_fee = await Fee.search([['order_return_id', '=', order.id]]);
                    let {to_remove, lines} = prepare_lines(data.fee, db_fee);
                    for (let r of to_remove) {
                        await Fee.remove([['id', '=', r]], { _client });
                    }
                    for (let r of lines) {
                        r.order_return_id = order.id;
                        await Fee.write(r, { _client });
                    }
                }
                await _client.query("COMMIT");
                _client.emit('committed');
                if (order.meta.row_count > 0) {
                    this.db.log(this.user.username, order.meta.is_update ? 'cập nhật' : 'tạo mới', 'pu.order.return', data, order.id);
                }
                return order;
            } catch (e) {
                this.log.error({stack: e.stack, msg: e.message}, 'cannot create return order');
                await _client.query("ROLLBACK");
                throw new Error('Lỗi khi tạo đơn trả hàng');
            } finally {
                _client.release();
            }
        }catch(e){
            this.log.error({stack: e.stack, msg: e.message}, 'cannot create return order');
            throw new Error('Lỗi khi tạo đơn trả hàng');
        }
    }
    async read(data, options){
        let records = await super.read(data, options);
        const Line = this.db.getModel('pu.order.return.line');
        const Fee = this.db.getModel('pu.order.return.fee');
        for(let r of records){
            r.lines = await Line.search([['order_return_id', '=', r.id]], {
                includes: ['product', 'unit'],
                fields: ['*', 'product.code', 'product.name', 'unit.display_name', 'product.purchasable']
            });
            if (r.status != status.DRAFT){
                //this info might not important
                let returned = await this.count_returned(r.inventory);
                for(let line of r.lines){
                    let rt = returned.find(l => l.id == line.line);
                    if (rt) {
                        line.qty_returned = rt.quantity;
                        line.qty_max = rt.max
                    } else {
                        line.qty_returned = 0;
                        line.qty_max = line.quantity;
                    }
                }
            } else {
                let lines = await this.lines_to_return(r.inventory);
                for(let line of lines){
                    let dbline = r.lines.find(l => l.line == line.line);
                    if (dbline){
                        line.quantity_return = dbline.quantity_return;
                    }
                }
                r.lines = lines;
            }
            r.fee = await Fee.search([['order_return_id', '=', r.id]]);
        }
        return records;
    }
    async create_request(id, opts, to_inv) {
        opts = opts || {};
        const Inventory = this.db.getModel('wh.inventory', this.context);
        const Order = this.db.getModel("pu.order", this.context);
        const TpOrder = this.db.getModel("tp.order", this.context);
        const Warehouse = this.db.getModel("wh.warehouse", this.context);
        const Supplier = this.db.getModel('product.supplier', this.context);
        const OrderInv = this.db.getModel("pu.order.return.inventory", this.context);
        const OrderReturnLine = this.db.getModel("pu.order.return.line", this.context);

        let {id: blackhole} = await Warehouse.get_blackhole();
        const order = (await this.read([['id', '=', id]]))[0];
        if (order.to_inv) {
            throw new Error('Đơn trả đã tạo yêu cầu xuất kho');
        }

        const real_order = await Order.findById(order.order_id);
        const real_order_line = await OrderReturnLine.read([['order_return_id', '=', id]]);

        let supplier_id = real_order.supplier;
        const supplier = await Supplier.findById(supplier_id);

        let _client = opts._client || (await this.pool.connect());
        try {
            await _client.query("BEGIN");

            let inv = await Inventory.write({
                owner: order.owner,
                supplier: order.supplier,
                reference: real_order.code, //?
                notes: order.notes,
                destination: blackhole,
                source: opts.source,//? phai lay tu phieu nhap kho chu.
                lines: real_order_line.map(l => {
                    return { status: 1, product: l.product,
                        vat: l.vat,
                        discount: l.discount,
                        discount_rate: l.discount_rate,
                        unit: l.unit, 
                        quantity: l.quantity_return, 
                        price: l.price 
                    }
                }),
                type: 23,
                carrier: { "driver": "", "phone": "" },
                buyer: { "party": "", "phone": "", customer: "" },
                operation: Inventory.operations.SHIP.id,
                delivery_date: order.expected_delivery,
            }, { _client });

            await OrderInv.write({ id, inventory: inv.id }, { _client });

            if (opts.create_tporder) {
                const InvLine = this.db.getModel('wh.inventory.line', this.context);
                const PurchaseTpOrder = this.db.getModel('pu.order.return.tp.order');
                const inv_lines = await InvLine.search([['inventory', '=', inv.id]],
                    {
                        includes: ['product', 'unit'],
                        fields: ['wh_inventory_line.*', 'product.name', 'product.code', 'id.quantity', 'unit.display_name'],
                        joins: [
                            { to: 'tp.order.wh', by: 'id', column: 'inventory_line' }
                        ],
                        _client,
                    });

                const source = await Warehouse.findById(opts.source);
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
                    pickup: source.address,
                    drop_point: supplier.address,
                    reference: real_order.code,
                    planned_date: real_order.expected_delivery,
                    planned_time: opts.planned_time,
                    notes: order.notes,
                    receiver_name: supplier.name,
                    receiver_phone: supplier.phone,
                    owner: real_order.owner,
                    is_cod: opts.is_cod,
                    cod_amount: opts.cod_amount,
                    lines
                }, { _client });
                //map
                await PurchaseTpOrder.write({ id: tpo.id, order_return_id: order.id }, { _client });
            }

            await this._write({
                id, status: status.REQUESTED, to_inv
            }, {_client});

            await this._write_note(id, `Cập nhật trạng thái: ${status._properties[status.REQUESTED].text}`, _client)

            await _client.query("COMMIT");
            _client.emit('committed');
            return order;
        } catch (e) {
            this.log.error({err: e.message}, 'pu.order.return create failed');
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            if (!opts._client) {
                _client.release();
            }
        }
    }
}

module.exports = PurchaseOrderReturn;