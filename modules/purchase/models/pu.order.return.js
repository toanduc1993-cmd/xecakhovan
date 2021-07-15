const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;

const status = {
    DRAFT: 1,
    COMPLETED: 5,
    RECEIVED: 10,
    REQUESTED: 20,
    CANCELED: 2,
    _properties: {
        1:  { text: 'Mới'},
        5:  { text: 'Đã trả'},
        10:  { text: 'Đã xuất kho'},
        20:  { text: 'Đã gửi Y/C xuất kho'},
        2:  { text: 'Hủy'},
    }
}

class PurchaseOrderReturn extends Model {
    constructor(db){
        super("pu_order_return", {
            id: {pk: true, datatype: "serial", label: 'ID'},
            code: {datatype: DATATYPES.SHORT_STRING, required, label: "Mã"},
            order_id: {datatype: DATATYPES.INTEGER, relationship: {model: 'pu.order', ondelete: "CASCADE"}},
            amount: {datatype: DATATYPES.FLOAT, label: 'Số tiền cần thu'},
            order_code: {datatype: DATATYPES.STRING, required, label: 'Mã đơn hàng'},
            created_by: {datatype: DATATYPES.STRING, required, label: 'Người tạo'},
            status: {datatype: DATATYPES.SMALLINT, required, label: 'Trạng thái', default: 1},
            notes: {datatype: DATATYPES.STRING, label: 'Ghi chú'},
            supplier: {datatype: DATATYPES.INTEGER, label: 'Nhà cung cấp', relationship: {model: 'product.supplier', ondelete: "CASCADE"}},
            owner: {datatype: DATATYPES.INTEGER, label: 'Chủ hàng', relationship: {model: 'wh.storer', ondelete: "CASCADE"}},
            shipping_notes: {datatype: DATATYPES.STRING, label: 'Ghi chú đơn mua'},
            paid: {datatype: DATATYPES.FLOAT, label: 'Số tiền đã thu'},
            to_inv: {datatype: DATATYPES.INTEGER, label: 'Yêu cầu nhập kho', default: 0},
        }, db);
        this.status = status;
        this.fields.status.options = this.statuses();
    }

    permissions(){
        return {
            read: auth.VIEW_ORDER.id,
            write: auth.CREATE_ORDER.id,
            create_request: auth.MANAGE.id,
        }
    }

    statuses(){
        return Object.keys(status._properties).map(s => {
            return {
                id: s, text: status._properties[s].text
            }
        })
    }

    async remove(domains) {
        try {
            let records = await super.search(domains, {fields: ['id', 'status']});
            let check_status = records.filter(i => i.status != this.status.DRAFT);
            if(check_status.length > 0) {
                throw new Error('Chỉ xóa được những đơn ở trạng thái mới');
            }
            let rs = await super.remove(domains);
            return rs;
        } catch(e) {
            throw e;
        }
    }

    async _read_for_print(domains, options){
        options = options || {};
        if (!options.joins){
            options.joins = [];
        }

        if (!options.fields){
            options.fields = [];
        }

        if (!options.includes){
            options.includes = [];
        }

        options.joins.push({to: 'user', by: 'created_by', column: 'username', as: 'user_account'});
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
        for(let record of records){
            options.fields = [];
            options.joins = [];
            options.includes = [];
            record.status_text = status._properties[record.status].text;
            record.address_text = '';
            if(record.supplier_address) {
                let address = await Address.findById(record.supplier_address);
                record.address_text = address.line1 + ', ';
                record.address_text += address.ward + ', ';
                record.address_text += address.district + ', ';
                record.address_text += address.province;
            }
            options.joins.push({to: 'product', by: 'product', column: 'id', as: 'product'});
            options.joins.push({to: 'res.unit', by: 'unit', as: 'product_unit'});
            options.fields.push('pu_order_return_line.*');
            options.fields.push('product.name');
            options.fields.push('product.code');
            options.fields.push('product_unit.display_name');
            let lines = await PuOrderReturnLine.read([['order_return_id', '=', record.id], ['quantity_return', '<>', 0]], options);
            record.lines = lines;
            let fee = await PuOrderReturnFee.read([['order_return_id', '=', record.id]]);
            record.fee_ck = [];
            record.fee_tk = [];
            for(let f of fee) {
                if(f.category == 'TH-TK00001') {
                    record.fee_tk.push(f);
                } else {
                    record.fee_ck.push(f);
                }
            }
            for(let c of record.fee_ck) {
                c.amount *= -1;
            }
        }
        return records;
    }

    async search(domains, options){
        options = options || {};
        let search_by_product = domains.find(d => d[0] == 'product');
        if (search_by_product){
            if (!options.joins){
                options.joins = [];
            }
            options.distinct_on = 'pu_order_return.id';
            options.joins.push({to: 'pu.order.return.line', by: 'id', column: 'order_return_id', as: 'line'});
            options.joins.push({to: 'product', by: 'line.product', column: 'id', as: 'product'});
            domains.push('|');
            domains.push(['product.code', 'ilike', search_by_product[2]])
            domains.push(['product.name', 'ilike', search_by_product[2]])
            domains.push(['line.quantity_return', '<>', 0])
            domains.splice(domains.indexOf(search_by_product), 1);
        }
        let records = await super.search(domains, options);
        for(let record of records){
            if (record.status){
                record.status_text = status._properties[record.status].text;
            }
        }
        return records;
    }

    async write(data, options){
        const Line = this.db.getModel('pu.order.return.line', this.context);
        const Sequence = this.db.getModel('res.sequence', this.context);

        let lines = data.lines;
        
        let _client = await this.pool.connect();

        if(!lines) {
            let order = await super.write(data);
            if (order.meta.row_count > 0){
                this.db.log(this.user.username, order.meta.is_update ? 'cập nhật' : 'tạo mới', 'pu.order.return', data, order.id);
            }
            return order;
        } else {
            try{
                //start transaction
                await _client.query("BEGIN");
    
                let sequence = await Sequence.findById('pu.order.return.seq');
                if(!data.code) {
                    data.code = await Sequence.generate(sequence, data);
                }
                data.created_by = this.user.username;
                
                let order = await super.write(data, {_client});
    
                for(let line of lines) {
                    delete line.updated_at;
                    delete line.created_at;
                    line.order_return_id = order.id;
                    await Line.write(line, {_client});
                }

                if (data.fee){
                    const Fee = this.db.getModel('pu.order.return.fee');
                    let db_fee = await Fee.search([['order_return_id', '=', order.id]]);
                    for(let r of db_fee){
                        if (!data.fee.find(re => re.id == r.id)){
                            await Fee.remove([['id', '=', r.id]], {_client});
                        }
                    }

                    for(let r of data.fee){
                        r.order_return_id = order.id;
                        await Fee.write(r, {_client});
                    }
                }
                await _client.query("COMMIT");
                _client.emit('committed');
                _client.release();
                if (order.meta.row_count > 0){
                    this.db.log(this.user.username, order.meta.is_update ? 'cập nhật' : 'tạo mới', 'pu.order.return', data, order.id);
                }
                return order;
            }catch(e){
                await _client.query("ROLLBACK");
                _client.release();
                throw e;
            } finally {
    
            }
        }
    }

    async create_request(id, opts, to_inv) {
        opts = opts || {};
        const Inventory = this.db.getModel('wh.inventory', this.context);
        const Order = this.db.getModel("pu.order", this.context);
        const TpOrder = this.db.getModel("tp.order", this.context);
        const Warehouse = this.db.getModel("wh.warehouse", this.context);
        const Supplier = this.db.getModel('product.supplier');
        const OrderInv = this.db.getModel("pu.order.return.inventory", this.context);
        const OrderReturnLine = this.db.getModel("pu.order.return.line", this.context);

        let blackhole = await Warehouse.search([['type', '=', 'blackhole']]);
        if (blackhole.length){
            blackhole = blackhole[0].id;
        }else{
            blackhole = 0;
        }
        const order = (await this.read([['id', '=', id]]))[0];

        if(order.to_inv) {
            throw new Error('Đơn trả đã tạo yêu cầu xuất kho');
        }

        const real_order = await Order.findById(order.order_id);
        const real_order_line = await OrderReturnLine.read([['order_return_id', '=', id]]);

        let supplier_id = real_order.supplier;
        const supplier = await Supplier.findById(supplier_id);

        let _client = opts._client || (await this.pool.connect());
        try{
            await _client.query("BEGIN");

            let inv = await Inventory.write({
                owner: real_order.owner,
                supplier: real_order.supplier,
                reference: real_order.code,
                notes: order.notes,
                destination: blackhole,
                source: opts.source,
                lines: real_order_line.map(l => {
                    return {status: 1, product: l.product, unit: l.unit, quantity: l.quantity_return, price: l.price}
                }),
                type: 23,
                carrier:{"driver":"","phone":""},
                buyer:{ "party":"", "phone":"",  customer: ""},
                operation: Inventory.operations.SHIP.id,
                delivery_date: order.expected_delivery,
            }, {_client});

            await OrderInv.write({id, inventory: inv.id}, {_client});

            if (opts.create_tporder){
                const InvLine = this.db.getModel('wh.inventory.line', this.context);
                const PurchaseTpOrder = this.db.getModel('pu.order.return.tp.order');
                const inv_lines = await InvLine.search([['inventory', '=', inv.id]],
                {
                  includes: ['product', 'unit'],
                  fields: ['wh_inventory_line.*', 'product.name', 'product.code', 'id.quantity', 'unit.display_name'],
                  joins: [
                    {to: 'tp.order.wh', by: 'id', column: 'inventory_line'}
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
                        wh_sources: [{id: l.id, quantity: l.quantity}],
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
                }, {_client});
                //map
                await PurchaseTpOrder.write({id: tpo.id, order_return_id: order.id}, {_client});
            }

            order.to_inv = to_inv;
            order.status = 20;
            await this.write(order);

            await _client.query("COMMIT");
            _client.emit('committed');
            return order;
        }catch(e){
            console.log(e);
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            if (!opts._client){
                _client.release();
            }
        }
    }
}

module.exports = PurchaseOrderReturn;