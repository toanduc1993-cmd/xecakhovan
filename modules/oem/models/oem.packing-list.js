const core = require('template-core');
const {DATATYPES, Model} = core.models;
const {round} = core.utils;
const utils = require('template-core/db/utils');

const auth = require('../auth');
const required = true;

class OEMPackingList extends Model {
    constructor(db){
        super("oem_packing_list", {
            id: {pk: true, datatype: DATATYPES.BIG_SERIAL, label: "ID"},
            code: {datatype: DATATYPES.STRING, required, label: "Mã hàng về"},
            product: {datatype: DATATYPES.INTEGER, required, label: 'Sản phẩm', relationship: {model: 'product', ondelete: 'CASCADE'}},
            quantity: {datatype: DATATYPES.DECIMAL, required, label: 'Số lượng'},
            qty_available: {datatype: DATATYPES.DECIMAL_3, required, label: 'Số lượng còn lại'},
            unit: {datatype: DATATYPES.INTEGER, required, label: "Đơn vị", relationship: {model: 'res.unit'}},
            picked_date: {datatype: DATATYPES.DATE, label: "Ngày bốc hàng"},
            warehouse: {datatype: DATATYPES.INTEGER, label: "Kho nhập", relationship: {model: 'wh.warehouse'}},
            notes: {datatype: DATATYPES.STRING_LONG, label: 'Ghi chú', default : ''},
        }, db);
    }

    permissions(){
        return {
            write: auth.MANAGE.id,
            read: auth.MANAGE.id,
            get_next_order: auth.VIEW_ORDER.id,
            create_request: auth.REQUEST_INV.id,
        }
    }


    async find_order(domains, packing_domains){
        let _domains = domains.map(d => {
            if (Array.isArray(d)){
                return ['T1.' + d[0], d[1], d[2]];
            }else{
                return d;
            }
        });
        if (packing_domains && packing_domains.length > 0){
            _domains = _domains.concat(packing_domains.map(d => {
                if (Array.isArray(d)){
                    return ['T3.' + d[0].replace('oem_packing_list.', ''), d[1], d[2]];
                }else{
                    return d;
                }
            }))
        }
        const where = utils.evalPrefix(_domains);
        const sql = `SELECT T1.* FROM pu_order T1
        JOIN pu_order_line T2 ON T1.id = T2.order_id
        JOIN oem_packing_list T3 ON T2.product = T3.product
        WHERE ${where.text}
        ORDER BY T1.ordered_date ASC NULLS FIRST, T1.id ASC
        LIMIT 1`;
        
        const rs = await this.pool.query({
            text: sql,
            values: where.values
        });
        return rs.rows[0];
    }

    /**
     * Tìm đơn hàng để tạo ycnk.
     * 
     * Trường hợp chỉ định 1 đơn hàng, thì truyền opts.order_id hoặc opts.order_code
     * 
     * @param {*} after 
     * @param {*} selected 
     * @param {*} opts 
     * @returns 
     */
    async get_next_order(after, selected, opts={}){
        let has_product = await this.count([['qty_available', '>', 0]]);
        if (has_product == 0){
            //no more product.
            return null;
        }
        const Order = this.db.getModel('pu.order', this.context);
        let order = null;
        let fitler_domains = false;

        if (Array.isArray(selected) && selected.length > 0){
            fitler_domains = [['id', 'IN', selected]];
        }else if (typeof selected == 'object' && selected.domains){
            fitler_domains = selected.domains;
        }

        //có thể lấy đơn ở các trạng thái: đã đặt mua, hàng đã về hoặc đã nhập 1 phần.
        const order_domains = [
            ['type', 'STARTS', 'OEM'],
            ['status', 'IN', [30, 40, 51]], 
        ]
        if (fitler_domains){
            const warehouses = await this._search(fitler_domains, {order_by: []}, {select: "distinct warehouse"});
            if (warehouses.length > 1){
                throw new Error('Dòng đã chọn thuộc các kho khác nhau');
            }
            if (warehouses[0].warehouse){
                order_domains.push(['destination', '=', warehouses[0].warehouse]);
            }
        }

        if (opts.order_code){
            order = await Order.first([['code', '=', opts.order_code.trim()]]);
            if (order){
                //dánh dấu để luôn return kể cả trong trường hợp khong có dòng sp nào.
                opts.order_id = order.id;
            }
        }else if (opts.order_id > 0){
            order = await Order.findById(opts.order_id);
        }else{
            if (!after || isNaN(after)){
                after = 0;
            }
            
            if (after > 0){
                const prev_order = await Order.findById(after);
                if (prev_order.ordered_date){
                    //JS Date chỉ có đến miliseconds 0.000
                    //Postgres NOW() có đến sub miliseconds 0.000000
                    //nếu ordered_date bị set bằng now() thì sẽ bị loop.
                    order_domains.push('|');  
                    order_domains.push(['ordered_date', '>', prev_order.ordered_date])
                    order_domains.push('&');
                    order_domains.push(['ordered_date', '=', prev_order.ordered_date])
                    order_domains.push(['id', '>', after])    
                }else{
                    order_domains.push(['id', '>', after])
                }
            }
            
            // order = await Order.first(order_domains, {
            //     order_by: [ 'ordered_date', 'asc nulls first', 'id', 'asc']
            // });
            order = await this.find_order(order_domains, fitler_domains);
        }
        if (order){
            const Lia = this.db.getModel('pu.liability.line');
            const Unit = this.db.getModel('res.unit');
            const SupplierUser = this.db.getModel('supplier.user', this.context);
            const Conv = Unit.create_converter();
            
            const assigned = await SupplierUser.is_assigned(this.user.id, order.supplier);
            if (!assigned){
                if (opts.order_id > 0){
                    //dang lay don hang chi dinh. khong tim don tiep theo.
                    return null;
                }
                return this.get_next_order(order.id, selected);
            }

            let data = await Order.read([['id', '=', order.id]], {includes: ['owner'], fields: ['*', 'owner.name']});
            data = data[0];
            let created = await Lia.count_created(order.id);
            let arrived_cached = {};

            let lines = data.lines.map(l => {
              let c = created.find(line => line.id == l.id);
              let quantity = parseFloat(l.quantity);
              if (c){
                quantity = round(quantity - c.quantity, 2);
              }
              return {
                selected: true,
                product: l.product,
                unit_obj: l.unit_obj,
                code: l.product_code,
                name: l.product_name,
                vat: l.vat,
                quantity,
                price: l.price,
                discount: l.discount,
                discount_rate: l.discount_rate,
                unit: l.unit_display_name,
                unit_id: l.unit,
                order_line_id: l.id,
                max: quantity,
              }
            }).filter(l => l.quantity > 0);
            for(let line of lines){
                let arrived = null;
                let cached_key = [line.product].join('-');

                if (arrived_cached[cached_key]){
                    arrived = arrived_cached[cached_key]
                }else{
                    //truong hop có nhiều dòng hàng về?
                    let domains = [['product', '=', line.product], ['qty_available', '>', 0]];
                    if (fitler_domains){
                        domains = domains.concat(fitler_domains);
                    }
                    arrived = await this.search(domains);
                    arrived_cached[cached_key] = arrived;
                }
                if (arrived && arrived.length > 0){
                    let cached = arrived[0];
                    line._source = cached.code;
                    line._source_id = cached.id;
                    //convert quantity to unit
                    if (cached.unit == line.unit_id){
                        if (cached.qty_available < line.max){
                            line.quantity = cached.qty_available;
                        }
                        cached.qty_available -= line.quantity;
                    }else{
                        let quantity = await Conv.convert(cached.qty_available, cached.unit, line.unit_id);
                        if (quantity < line.max){
                            line.quantity = quantity;
                        }
                        cached.unit = line.unit_id;
                        cached.qty_available = quantity - line.quantity;
                    }
                    //đã dùng hết hàng về, nhưng vẫn còn.
                    //tìm kiếm hàng về trong dòng khác
                    if (cached.qty_available <= 0){
                        //remove first element.
                        arrived.shift();
                        cached = undefined;
                        if (line.quantity < line.max){
                            let split_line = Object.assign({}, line);
                            delete split_line._source;
                            delete split_line._source_id;
                            split_line.quantity = line.max - line.quantity;
                            split_line.max = split_line.quantity;
                            line.max = line.quantity;
                            lines.push(split_line);
                        }
                    }
                }else{
                    line.quantity = 0;
                }
            }
            lines = lines.filter(l => l.quantity > 0);
            if (lines.length > 0 || opts.order_id > 0){
                return {
                    order: data,
                    lines,
                };
            }else{
                return this.get_next_order(order.id, selected);
            }
        }else{
            //no order
            return null;
        }
    }
    async write(args, opts={}){
        if (args.id){
            delete args.qty_available;
        }else{
            args.qty_available = args.quantity;
        }
        return super.write(args, opts);
    }
    async _import(args, opts){
        const Product = this.db.getModel('product');
        if (args.product_code && !args.product){
            let product = await Product.findOne([['code', '=', args.product_code]]);
            args.product = product.id;
        }
        if (args.id){
            delete args.qty_available;
        }else{
            args.qty_available = args.quantity;
        }
        return super._import(args, opts);
    }

    importable_fields(){
        let fields = super.importable_fields();
        return fields.concat([
            {field: 'product_code', label: "Mã SP", required: false}
        ])
    }
    async _update_available(client, id, quantity){
        quantity = round(quantity, 3);
        let rs = await client.query({
            text: `UPDATE ${this.tableName} SET qty_available=qty_available+$2 WHERE id=$1 RETURNING qty_available, quantity`,
            values: [id, quantity]
        })
        let row = rs.rows[0];
        if (row){
            if (row.qty_available < 0){
                throw new Error('Số lượng không còn đủ');
            }else if (row.qty_available > row.quantity){
                throw new Error('Số lượng không hợp lệ');
            }else {
                //nếu vẫn còn < 0.01 thì sẽ bị coi là dust. cho về 0.
                if (row.qty_available < 0.01){
                    await client.query({
                        text: `UPDATE ${this.tableName} SET qty_available=0 WHERE id=$1 RETURNING qty_available, quantity`,
                        values: [id]
                    })
                }
            }
        }
        return row;
    }

    async create_request(id, opts){
        opts = opts || {};
        const PO = this.db.getModel('pu.order', this.context);
        const Map = this.db.getModel('oem.packing-list.po-line');
        const Unit = this.db.getModel('res.unit');
        const Converter = Unit.create_converter();

        let _client = await this.pool.connect();
        opts._client = _client;
        try{
            await _client.query("BEGIN");
            //hàm _create_request đảm bảo line.unit sẽ phải giống unit ở trong đơn hàng.
            for(let line of opts.lines){
                line.packing_list = line._source_id;
            }
            let {inv} = await PO._create_request(id, opts);
            for(let line of opts.lines){
                if (line.code == 'CK' || !line._source_id){
                    continue;
                }
                await Map.write({
                    packing_list_id: line._source_id,
                    po_line: line.order_line_id,
                    quantity: line.quantity,
                    unit: line.unit_id
                }, {_client});
                const source_line = await this.findById(line._source_id);
                //convert ngược lại unit của nhập hàng để trừ cho đúng
                const qty_change = await Converter.convert(line.quantity, line.unit_id, source_line.unit);
                await this._update_available(_client, line._source_id, -qty_change);
            }
            await _client.query("COMMIT");
            _client.emit('committed');
            return true;
        }catch(e){
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            //if the client is from options, do not release.
            _client.release();
        }
    }
}

module.exports = OEMPackingList;