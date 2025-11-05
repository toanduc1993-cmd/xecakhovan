const core = require('template-core'), 
      numeral = require('numeral');
const {DATATYPES, Model} = core.models;
const utils = core.utils;

const auth = require('../auth');
const { COMBO_ORDER_STATUSES, INV_OPERATIONS, INV_STATUSES } = require('./const');
const required = true;
const DISCOUNT_PRECISION = 3;
const status = COMBO_ORDER_STATUSES;
const status_flow = [
    {from: status.DRAFT, to: status.INV_REQUESTED, perm: auth.COMBO_CREATE},
    {from: status.DRAFT, to: status.CANCELED, perm: auth.COMBO_CREATE},
    {from: status.INV_REQUESTED, to: status.ISSUED, perm: auth.COMBO_CREATE},
    {from: status.INV_REQUESTED, to: status.CANCELED, perm: auth.COMBO_CREATE},
    {from: status.ISSUED, to: status.RECEIVED, perm: auth.COMBO_CREATE},
    {from: status.RECEIVED, to: status.COMPLETED, perm: auth.COMBO_CREATE},
]
const OPERATIONS = {
    PACK: 'PACK',
    UNPACK: 'UNPACK',
}

class ComboOrder extends Model {
    constructor(db){
        super("combo_order", {
            id: {pk: true, datatype: 'serial', label: 'ID'},
            status: {datatype: DATATYPES.SMALLINT, required, label: 'Trạng thái', default: 1},
            created_by: {datatype: DATATYPES.STRING, required, label: 'Người tạo'},
            owner: {datatype: DATATYPES.INTEGER, required, label: 'Chủ hàng', relationship: {model: 'wh.storer'}},
            warehouse: {datatype: DATATYPES.INTEGER, required, label: 'Kho', relationship: {model: 'wh.warehouse'}},
            operation: {datatype: DATATYPES.STRING, required, label: 'Loại (tách/gộp)'},
            notes: {datatype: DATATYPES.STRING_LONG, label: 'Ghi chú'},
            meta: {datatype: DATATYPES.JSON, label: "Meta"},
        }, db);
        this.STATUS = status;
        this.fields.status.options = this.statuses();
    }

    permissions(){
        return {
            read: auth.COMBO_VIEW.id,
            write: auth.COMBO_CREATE.id,
            check_availability: auth.COMBO_CREATE.id,
            check_instock: auth.COMBO_CREATE.id,
            create_request: auth.COMBO_CREATE.id,
            create_receive_request: auth.COMBO_CREATE.id,
            statuses: true,
        }
    }
    static STATUS = status;
    statuses(){
        return Object.keys(status._properties).map(s => {
            return {
                id: s, text: status._properties[s].text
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

    async check_instock(owner, warehouse, product_ids){
        try {
            let rs = {};

            const sql_instock = `SELECT i.product, SUM(i.qty_instock) as quantity 
            FROM wh_inventory_line i
            JOIN wh_location l on i.location = l.id
            WHERE i.qty_instock > 0 AND i.product = ANY($1) AND i.owner = $2 AND l.warehouse = $3
            GROUP BY i.product`
            let instock = await this.pool.query({
                text: sql_instock,
                values: [product_ids, owner, warehouse]
            });
            instock = instock.rows;
            for(let p of product_ids){
                let qty_instock = instock.find(i => i.product == p);
                rs[p] = {
                    max: qty_instock.quantity,
                    bom: []
                }
            }
            return rs;
        } catch (error) {
            this.log.error({stack: error.stack}, error.message);
            throw error;
        }
    }

    /**
     * Tính toán số lượng combo tối đa có thể làm được dựa theo tồn kho của các sản phẩm thành phần.
     * @param {*} order_id 
     * @param {*} owner 
     * @param {*} product_ids 
     * @returns 
     */
    async check_availability(owner, warehouse, product_ids){
        try {
            let rs = {};
            const ProductCombo = this.db.getModel('product.combo');
            let combos = await ProductCombo.search([['product', 'IN', product_ids]]);
            let item_product_ids = combos.map(c => c.item);

            const sql_instock = `SELECT p.id as product, p.name, p.code, SUM(i.qty_instock) as quantity 
            FROM wh_inventory_line i
            JOIN wh_location l on i.location = l.id
            JOIN product p ON i.product = p.id
            WHERE i.qty_instock > 0 AND i.product = ANY($1) AND i.owner = $2 AND l.warehouse = $3
            GROUP BY p.id`
            let instock = await this.pool.query({
                text: sql_instock,
                values: [item_product_ids, owner, warehouse]
            });
            instock = instock.rows;
            
            for(let p of product_ids){
                let max=null;
                let bom = combos.filter(c => c.product == p);
                for(let b of bom){
                    let qty_instock = instock.find(i => i.product == b.item);
                    b.instock = 0;
                    if (!qty_instock){
                        max = 0;
                    }else{
                        b.instock = qty_instock.quantity;
                        b.name = qty_instock.name;
                        b.code = qty_instock.code;
                        let quantity = Math.floor(qty_instock.quantity / b.quantity);
                        if (max !== null){
                            max = Math.min(max, quantity);
                        }else{
                            max = quantity;
                        }
                    }
                }
                rs[p] = {
                    max,
                    bom
                }
            }
            return rs;
        } catch (error) {
            this.log.error({stack: error.stack}, error.message);
            throw error;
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
        let flow = status_flow.find(s => s.from == order.status && s.to == target);
        if (flow) {
            let _client = await this.pool.connect();
            try{
                await _client.query("BEGIN");
                let rs = await super._write({
                    id,
                    status: target
                }, {_client}, {no_db_log: true});
                await _client.query("COMMIT");
                _client.emit('committed');
                await this.db.log('system', reason, 'combo.order.update', {id, from: order.status, to: target}, id);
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

    async set_status(id, target){
        let updated = await this._might_set_status(id, target, 'Cập nhật trạng thái');
        if (!updated){
            throw new Error("Không thể thay đổi trạng thái.")
        }
    }

    async _do_write(data, options={}){
        const Line = this.db.getModel('combo.order.line', this.context);
        const StorerUser = this.db.getModel('wh.storer.user', this.context);
        const Product = this.db.getModel('product');

        let lines = data.lines.filter(l => l.quantity > 0).map(l => {
            return l;
        });

        for (let line of lines) {
            let product = await Product.findById(line.product)
            if(!product.is_combo){
                throw new Error(`Sản phẩm ${product.code}.${product.name} không phải combo`);
            }
            let unit = await Product.check_unit(line.product, line.unit);
            if (!unit){
                throw new Error(`Sản phẩm ${product.code}.${product.name} chọn sai đơn vị tính`);
            }
        }
        let current_lines = [];
        
        if (data.id){
            let order = await this.findById(data.id);
            if (status._properties[order.status].update !== true){
                throw new Error('Action denied');
            }
            current_lines = await Line.search([['order_id', '=', data.id]], {});
            delete data.code;
            delete data.status;
        }else{
            data.status = status.DRAFT;
            data.created_by = this.user.username;
        }
        if (!(await StorerUser.has_access(data.owner))){
            throw new Error('E504: Bạn không có quyền thực hiện với chủ hàng này');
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
                    should_removed.delete(id.value);
                }
            }
        }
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
            this.db.log(this.user.username, order.meta.is_update ? 'cập nhật' : 'tạo đơn', 'combo.order', data, order.id);
        }
        return order;
    }

    async write(data, options={}){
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
        opt_mod.joins = options.joins.concat(opt_mod.joins);
        return super._search(domains, Object.assign({}, options, opt_mod), extra);
    }

    async search(domains, options={}){
        if (options.dropdown == true){
            return this.dropdown(domains, options);
        }
        let records = await this._search(domains, options);
        for(let record of records){
            if (record.status){
                let _status = status._properties[record.status];
                record.status_text = _status ? _status.text : record.status;
                record._status = _status;
            }
        }
        return records;
    }
    async read(domains, options){
        let records = await this.search(domains, options);
        const Line = this.db.getModel('combo.order.line');
        for(let i=0; i<records.length; i++){
            let record = records[i];
            record._editable = status._properties[record.status].update;
            let items = await Line.search([['order_id', '=', record.id]], {
                includes: ['product', 'unit'],
                fields: [
                    '*', 
                    'product.code', 
                    'product.name',
                    'unit.display_name', 
                    'unit.precision', 
                    'unit.rate', 
                    'unit.factor'
                ]
            });
            record.lines = items.map(l => {
                l.unit_obj = {rate: l.unit_rate, factor: l.unit_factor, precision: l.unit_precision}
                return l;
            });
            //record.inventories = await this._get_inventory(record.id);
        }
        return records;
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

    /** Tao yeu cau xuat kho */
    async create_request(id, opts){
        opts = opts || {};
        const Inventory = this.db.getModel('wh.inventory', this.context);
        const Warehouse = this.db.getModel("wh.warehouse");
        const StorerUser = this.db.getModel('wh.storer.user', this.context);
        const Product = this.db.getModel('product');
        const ProductCombo = this.db.getModel('product.combo');

        let blackhole = await Warehouse.search([['type', '=', 'blackhole']]);
        if (blackhole.length){
            blackhole = blackhole[0].id;
        }else{
            blackhole = 0;
        }

        const order = (await this.read([['id', '=', id]]))[0];
        if (!(await StorerUser.has_access(order.owner))){
            throw new Error('E001: Bạn không có quyền thực hiện với chủ hàng này');
        }
        if (order.meta.inv_out){
            throw new Error('Đã tạo yêu cầu xuất kho');
        }
        let _client = opts._client || (await this.pool.connect());
        try{
            await _client.query("BEGIN"); 
            let lines = [];
            let inv_type = 28;
            if (order.operation == OPERATIONS.PACK){
                inv_type = 29;
                //TODO: Gộp các dòng cùng sản phẩm
                for(let line of order.lines){
                    let product_items = await ProductCombo.search([['product', '=', line.product]]);
                    for(let item of product_items){
                        let item_product = await Product.findById(item.item);
                        let unit = await Product.get_base_unit(item_product.id);
                        lines.push({
                            status: 2, 
                            product: item.item, 
                            quantity: line.qty_base * item.quantity, 
                            unit: unit.id,
                            price: item_product.list_price,
                            issue_code: 9,
                            meta: {
                                combo_line_id: line.id
                            }
                        })
                    }
                }
            }else{
                inv_type = 28;
                for(let line of order.lines){
                    let item_product = await Product.findById(line.product);
                    lines.push({
                        status: 2, 
                        product: line.product,
                        quantity: line.quantity,
                        unit: line.unit,
                        price: item_product.list_price,
                        issue_code: 9,
                        meta: {
                            combo_line_id: line.id
                        }
                    })
                }
            }
            let inv = await Inventory.write({
                owner: order.owner,
                reference: `COMBO-${order.operation}.${order.id}`,
                notes: order.notes,
                destination: blackhole,
                source: order.warehouse,
                meta: {
                    combo_order_id: order.id
                },
                lines,
                type: inv_type, //xuất nguyên liệu
                carrier:{"driver":"","phone":""},
                buyer:{
                    "party":"",
                    "shipto": "",
                    "phone": "",
                },
                operation: Inventory.operations.SHIP.id,
            }, {_client, _shippable: true});

            order.meta.inv_out = {id: inv.id, code: inv.code}
            await this._write({
                id: order.id,
                status: status.INV_REQUESTED,
                meta: order.meta
            }, {_client});

            await _client.query("COMMIT");
            _client.emit('committed');
            return order;
        }catch(e){
            this.log.error({stack: e.stack}, e.message);
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            //if the client is from options, do not release.
            if (!opts._client){
                _client.release();
            }
        }
    }

    /**
     * Tạo yêu cầu nhập kho
     * @param {*} id 
     * @param {*} opts 
     * @returns 
     */
    async create_receive_request(id, opts){
        opts = opts || {};
        const Inventory = this.db.getModel('wh.inventory', this.context);
        const InvLine = this.db.getModel('wh.inventory.line');
        const ComboInvLine = this.db.getModel('combo.inventory.line');

        const Warehouse = this.db.getModel("wh.warehouse");
        const StorerUser = this.db.getModel('wh.storer.user', this.context);
        const Product = this.db.getModel('product');
        const ProductCombo = this.db.getModel('product.combo');
        const debug = {};

        let blackhole = await Warehouse.search([['type', '=', 'blackhole']]);
        if (blackhole.length){
            blackhole = blackhole[0].id;
        }else{
            blackhole = 0;
        }

        const order = (await this.read([['id', '=', id]]))[0];
        if (!(await StorerUser.has_access(order.owner))){
            throw new Error('E001: Bạn không có quyền thực hiện với chủ hàng này');
        }
        if (order.meta.inv_in){
            throw new Error('Đã tạo yêu cầu nhập kho');
        }
        let _client = opts._client || (await this.pool.connect());
        try{
            await _client.query("BEGIN"); 
            let lines = [];
            //phải đánh dấu từng lô một để đảm bảo khi tách ra có thể khôi phục
            //lại đúng số lô.
            let sql = `SELECT 
t1.batch_id,
t0.product,
SUM(t1.quantity) as quantity
FROM wh_inventory_line t0 
JOIN wh_inventory_line_out t1 ON t0.id = t1.line
WHERE t0.inventory = $1
GROUP BY t1.batch_id, t0.product`;
            let rs = await this.pool.query({
                text: sql,
                values: [order.meta.inv_out.id]
            });
            const batches = rs.rows;
            batches.sort((a, b) => b.quantity - a.quantity);
            let inv_type;
            if (order.operation == OPERATIONS.PACK){
                inv_type = 18;
                //make sure that line_out match lines quantity?
                function find_batches(product, quantity){
                    let source = batches.find(b => b.product == product && b.quantity > 0);
                    if (source){
                        if (source.quantity >= quantity){
                            source.quantity -= quantity;
                            return [
                                {id: source.batch_id, quantity: quantity}
                            ]
                        }else{
                            let take = source.quantity;
                            source.quantity = 0;
                            return [
                                {id: source.batch_id, quantity: take}
                            ].concat(find_batches(product, quantity - take));
                        }    
                    }else{
                        throw new Error('Không còn lô để tạo combo');
                    }
                }
                for(let line of order.lines){
                    let bom = await ProductCombo.search([['product', '=', line.product]]);
                    let combo = {};
                    for(let i=0; i<line.qty_base; i++){
                        let key = [];
                        for(let item of bom){
                            let k = find_batches(item.item, item.quantity);
                            key = key.concat(k);
                        }
                        let key_str = key.map(k => k.id).join("-");
                        if (combo[key_str]){
                            combo[key_str].quantity ++;
                        }else{
                            combo[key_str] = {
                                quantity: 1,
                                batches: key
                            };
                        }
                    }
                    for(let key of Object.keys(combo)){
                        let qty = utils.round(line.quantity * combo[key].quantity / line.qty_base, 3);
                        let product = await Product.findById(line.product);
                        lines.push({
                            status: 1, 
                            product: line.product, 
                            quantity: qty, 
                            unit: line.unit,
                            price: product.list_price,
                            issue_code: 9,
                            meta: {
                                combo_batches: combo[key].batches
                            }
                        })
                    }
                }
            }else{
                inv_type = 19;
                for(let line of order.lines){
                    let bom = await ProductCombo.search([['product', '=', line.product]]);
                    let combo = {};
                    for(let i=0; i<line.qty_base; i++){
                        let batch = batches.find(b => b.product == line.product && b.quantity > 0);
                        if (!batch){
                            throw new Error('Không tìm thấy lô combo');
                        }
                        batch.quantity--;
                        //TODO: cache
                        let inv_line_combo = await InvLine.findById(batch.batch_id);
                        let key;
                        if (inv_line_combo.meta && inv_line_combo.meta.combo_batches){
                            key = inv_line_combo.meta.combo_batches;
                        }else{
                            key = [
                                {id: 'no-source', quantity: 0}
                            ]
                        }
                        let key_str = key.map(k => k.id).join("-");
                        if (combo[key_str]){
                            combo[key_str].quantity++;
                        }else{
                            combo[key_str] = {
                                quantity: 1,
                                batches: key
                            }
                        }
                    }
                    for(let key of Object.keys(combo)){
                        let k = combo[key];
                        if (key == 'no-source'){
                            for(let item of bom){
                                let product = await Product.findById(item.item);
                                let u = await Product.get_base_unit(product.id);
                                lines.push({
                                    status: 1, 
                                    product: product.id, 
                                    quantity: k.quantity * item.quantity, 
                                    unit: u.id,
                                    price: product.list_price,
                                    issue_code: 9,
                                    meta: {
                                        combo_line_id: line.id
                                    }
                                })
                            }
                        }else{
                            for(let item of k.batches){
                                let batch_line = await InvLine.findById(item.id);
                                let product = await Product.findById(batch_line.product);
                                let u = await Product.get_base_unit(product.id);
                                lines.push({
                                    status: 1, 
                                    product: batch_line.product, 
                                    quantity: k.quantity * item.quantity,
                                    expired_date: batch_line.expired_date,
                                    mfg_date: batch_line.mfg_date,
                                    best_before_date: batch_line.best_before_date,
                                    unit: u.id,
                                    price: product.list_price,
                                    issue_code: 9,
                                    batch_id: item.id,
                                    meta: {
                                        combo_line_id: line.id
                                    }
                                })
                            }
                        }
                    }
                }
            }
            let inv = await Inventory.write({
                owner: order.owner,
                reference: `COMBO-${order.operation}.${order.id}`,
                notes: order.notes,
                destination: order.warehouse,
                source: blackhole,
                meta: {
                    combo_order_id: order.id
                },
                lines,
                type: inv_type,
                carrier:{"driver":"","phone":""},
                buyer:{
                    "party":"",
                    "shipto": "",
                    "phone": "",
                },
                operation: INV_OPERATIONS.RECEIVE.id,
            }, {_client, _no_supplier: true});
            //write map. chỉ áp dụng cho phiếu gộp combo.
            if (order.operation == OPERATIONS.PACK){
                debug.order = order;
                let db_lines = await InvLine.search([['inventory', '=', inv.id]], {_client});
                for(let line of db_lines){
                    debug.line = line;
                    if (line.meta && line.meta.combo_batches){
                        for(let batch of line.meta.combo_batches){
                            debug.batch = batch;
                            await ComboInvLine.write({
                                inv_line: line.id,
                                source_batch: batch.id,
                                quantity: batch.quantity
                            }, {_client});
                        }
                    }
                }
            }

            order.meta.inv_in = {id: inv.id, code: inv.code}
            await this._write({
                id: order.id,
                meta: order.meta
            }, {_client});
            await Inventory._write({
                id: inv.id, 
                status: INV_STATUSES.AWAIT_RECEIVE.id
            }, {_client});
            await _client.query("COMMIT");
            _client.emit('committed');
            return order;
        }catch(e){
            this.log.error({stack: e.stack}, e.message);
            this.log.error(debug);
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

module.exports = ComboOrder;
