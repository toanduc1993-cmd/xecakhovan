const {Model, DATATYPES} = require('template-core').models;
const {moneyToText, round} = require('template-core').utils;
const moment = require('moment');
const auth = require('../auth');
const { ApiError } = require('../../api/errors');

class WhInventoryReturn extends Model{
    constructor(db, line){
        super('wh_inventory_return', {
            id: {pk: true, datatype: DATATYPES.INTEGER, relationship: {model: line | 'wh.inventory.line'}, label: 'ID'},
            return_id: {datatype: DATATYPES.INTEGER, relationship: {model: line | 'wh.inventory.line'}, label: 'Return Line ID'},
            reason: {datatype: DATATYPES.STRING, required: true, label: 'Lý do'},
            product: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: 'product'}, label: 'Sản phẩm'},
            qty_base: {datatype: DATATYPES.FLOAT, required: true, label: 'Số lượng cơ bản'}
        }, db);
    }
}

const {
    INV_STATUSES,
    INV_LINE_STATUSES,
    INV_OPERATIONS
} = require('./const');

class WhInventory extends Model {
    constructor(db){
        super("wh_inventory", {
            id: {pk: true, datatype: "serial", label: 'ID'},
            source: {datatype: DATATYPES.INTEGER, relationship: {model: 'wh.warehouse'}, required: true, label: 'Kho Nguồn'},
            destination: {datatype: DATATYPES.INTEGER, relationship: {model: 'wh.warehouse'}, required: true, label: 'Kho Đích'},
            code: {datatype: DATATYPES.SHORT_STRING, required: true, unique: true, label: 'Mã'},
            reference: {datatype: DATATYPES.SHORT_STRING, label: 'Tham chiếu'},
            effective_date: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày thực hiện'},
            planned_date: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày dự kiến'},
            delivery_date: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày nhận hàng mong muốn'},
            status: {datatype: DATATYPES.INTEGER, required: true, label: 'Trạng thái'},
            notes: {datatype: DATATYPES.TEXT, label: 'Ghi chú'},
            operation: {datatype: DATATYPES.INTEGER, required: true, label: 'Hành động'},
            state: {datatype: DATATYPES.SMALLINT, required: true, label: 'Tiến trình'},
            owner: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: 'wh.storer'}, label: 'Chủ hàng'},
            supplier: {datatype: DATATYPES.INTEGER, relationship: {model: 'product.supplier'}, label: 'Nhà cung cấp'},
            createdby: {datatype: DATATYPES.SHORT_STRING, label: 'Người lập', required: true},
            type: {datatype: DATATYPES.SMALLINT, required: true, label: 'Loại'},
            meta: {datatype: DATATYPES.JSON, label: 'Meta'},
        }, db)
        
        this.statuses = INV_STATUSES;
        this.line_status = INV_LINE_STATUSES;
        this.operations = INV_OPERATIONS;
        this.fields.status.options = Object.values(this.statuses).filter(t => t.id != 10);
        this.fields.type.options = [].concat(this.operations.RECEIVE.types)
                                        .concat(this.operations.SHIP.types)
                                        .concat(this.operations.INTERNAL.types);
        this.sequence = db.getModel("res.sequence");
        this._query_search_fields = ['code'];
    }

    permissions(){
        return {
            read: auth.VIEW.id,
            delete: auth.DELETE.id,
            stats: auth.VIEW.id,
            write: true,
            receive: true,
            ship: true,
            hold: true,
            release: true,
            cancel: auth.INV_CANCEL_LINE.id,
            shippable: true,
            get_instock: auth.INV_INSTOCK.id,
            get_instock_details: auth.INV_INSTOCK.id,
            o_ship: auth.INV_SHIP.id,
            o_transfer: auth.INV_SHIP.id,
            o_receive: auth.INV_RECEIVE.id,
            o_cancel: auth.INV_CANCEL.id,
            history_return: auth.INV_RECEIVE.id,
            prepare_misa: auth.VIEW.id,
            check_availability: auth.VIEW.id,
            suggest_location: auth.VIEW.id,
            write_itf: auth.INV_CREATE_ITF.id,
            get_materials: true,
            push_btcom_v3: auth.INV_CREATE.id,
            print_lines: auth.VIEW.id,
        }
    }
    lines(){
        return this.db.getModel('wh.inventory.line');
    }
    line_status_text(status){
        let s = Object.values(this.line_status).find(t => t.id == status);
        return s ? s.text : status;
    }
    carriers(){
        return this.db.getModel('wh.inventory.carrier');
    }
    lines_out(){
        return this.db.getModel('wh.inventory.line.out');
    }
    buyers(){
        return this.db.getModel('wh.inventory.buyer');
    }
    async sync(){
        await super.sync();
        const Enum = this.db.getModel('res.enum');
        await Enum.write({
            id: 'wh.printable.receive',
            name: 'Warehouse Inbound',
            module: 'warehouse',
            category: Enum.categories.PRINTABLE,
            evalue: 'wh.printable.receive',
            description: "",
        });
        await Enum.write({
            id: 'wh.printable.ship',
            name: 'Warehouse Outbound',
            module: 'warehouse',
            category: Enum.categories.PRINTABLE,
            evalue: 'wh.printable.ship',
            description: "",
        });
        await Enum.write({
            id: 'wh.printable.internal',
            name: 'Warehouse Internal',
            module: 'warehouse',
            category: Enum.categories.PRINTABLE,
            evalue: 'wh.printable.internal',
            description: "",
        });
        await Enum.write({
            id: 'wh.printable.stockcheck',
            name: 'Phiếu kiểm kho',
            module: 'warehouse',
            category: Enum.categories.PRINTABLE,
            evalue: 'wh.printable.stockcheck',
            description: "",
        });
        await Enum.write({
            id: 'wh.inventory.in',
            name: 'Warehouse Inbound',
            module: 'warehouse',
            category: Enum.categories.SEQUENCE,
            evalue: 'wh.inventory.in',
            description: "",
        })
        await Enum.write({
            id: 'wh.inventory.out',
            name: 'Warehouse Outbound',
            module: 'warehouse',
            category: Enum.categories.SEQUENCE,
            evalue: 'wh.inventory.out',
            description: "",
        })
        await Enum.write({
            id: 'wh.inventory.seq',
            name: 'Warehouse Sequence',
            module: 'warehouse',
            category: Enum.categories.SEQUENCE,
            evalue: 'wh.inventory.seq',
            description: "",
        })
    }

    type_text(type){
        let t = this.fields.type.options.find(o => o.id == type);
        return t ? t.text : `(${type})`;
    }

    async _count_inbound(product, location){
        let sql = `SELECT SUM(qty_approved) as quantity FROM ${this.lines().tableName} WHERE product=$1 AND location=$2 AND status=$3`;
        let result = await this.pool.query({
            text: sql,
            values: [product, location, this.line_status.RECEIVED.id]
        })
        return result.rows[0].quantity;
    }
    async _count_outbound(product, location, include_proposal){
        let sql = `SELECT SUM(qty_approved) as quantity FROM ${this.lines().tableName} WHERE product=$1 AND loc_from=$2 
        AND (status=$3 OR status=$4 ${include_proposal == true ? 'OR status=$5' : ''})`;
        let result = await this.pool.query({
            text: sql,
            values: [product, location, this.line_status.SHIPPED.id, this.line_status.RECEIVED.id, this.line_status.PROPOSAL.id]
        })
        return result.rows[0].quantity;
    }

    async _check_permission(warehouse, perm){
        if (this._user_can(auth.ALL_WAREHOUSE)){
            return true;
        }
        const User = this.db.getModel('wh.warehouse.user');
        return User.has_permission(this.user.party_id, warehouse, perm);
    }

    get_operation(id){
        if (typeof id == "number"){
            return Object.values(this.operations).find(t => t.id == id);
        }else{
            return this.operations[id.toUpperCase()]
        }
    }
    /**
     * Lấy số lượng tồn kho khả dụng. Nếu muốn tồn thực tế thì cần thêm params.
     * @param {Number} warehouse 
     * @param {*} product 
     */
    async get_instock(warehouse, product, details){
        const Product = this.db.getModel('product');
        let base_unit = await Product.get_base_unit(product);
        if (details){
            let rs = await this.pool.query({
                text: `SELECT l.id, l.qty_instock as quantity, l.expired_date, l.receive_date, lo.name, l.location, l.owner 
                FROM wh_inventory_line l 
                JOIN wh_location lo ON l.location = lo.id
                WHERE lo.warehouse=$1 AND l.product=$2 AND l.qty_instock > 0 AND l.status=$3
                ORDER BY l.expired_date, l.receive_date`,
                values: [warehouse, product, this.line_status.RECEIVED.id]
            });
            //order by expires date then by receive date
            return {
                base_unit,
                rows: rs.rows
            }
        }
        //Chuyen sang lấy tồn kho bằng giá trị qty_instock để tối ưu.
        let query = {
            text: `SELECT SUM(i.qty_instock) as quantity, l.name, i.location 
            FROM wh_inventory_line i 
            JOIN wh_location l ON i.location = l.id
            WHERE i.qty_instock > 0 AND i.status = 3 AND l.warehouse=$1 AND i.product=$2
            GROUP BY i.location, l.name`,
            values: [warehouse, product]
        }
        let rs = await this.pool.query(query);
        return {
            base_unit,
            rows: rs.rows.filter(r => r.quantity > 0)
        };
    }

    async get_instock_sum(warehouse, product, owner){
        return this.count_instock(product, owner, warehouse);
    }

    async count_instock(product, owner, warehouse){
        let sql =  `SELECT SUM(i.qty_instock) as quantity FROM wh_inventory_line i JOIN wh_location l ON i.location = l.id
        WHERE i.qty_instock > 0 AND i.product=$1`;
        let params = [product];
        if (owner){
            params.push(owner);
            sql += ` AND i.owner=$${params.length}`;
        }
        if (warehouse){
            params.push(warehouse);
            if (Array.isArray(warehouse)){
                sql += ` AND l.warehouse = ANY($${params.length})`;
            }else{
                sql += ` AND l.warehouse=$${params.length}`;
            }
        }
        let rs = await this.pool.query({
            text: sql, values: params
        });
        return (rs.rows[0].quantity || 0);
    }
    async instock_by_warehouse(product, owner){
        let sql =  `SELECT 
            SUM(i.qty_instock) as quantity, w.id, w.name
        FROM wh_inventory_line i 
        JOIN wh_location l ON i.location = l.id
        LEFT JOIN wh_warehouse w ON l.warehouse = w.id
        WHERE i.qty_instock > 0 AND i.product = $1
        `;
        let params = [product];
        if (owner){
            params.push(owner);
            sql += ` AND i.owner=$${params.length}`;
            sql += ' GROUP BY w.id ORDER BY w.id';
        }else{
            sql = `SELECT 
            SUM(i.qty_instock) as quantity, w.id, w.name, o.name as owner, o.id as owner_id
        FROM wh_inventory_line i 
        JOIN wh_location l ON i.location = l.id
        LEFT JOIN wh_warehouse w ON l.warehouse = w.id
        LEFT JOIN wh_storer o ON i.owner = o.id
        WHERE i.qty_instock > 0 AND i.product = $1
        GROUP BY w.id, o.id
        ORDER BY w.id, o.id
        `;
        }
        let rs = await this.pool.query({
            text: sql, values: params
        });
        return rs.rows;
    }
    async get_location_instock(location, product){
        let query = {
            text: `SELECT SUM(i.quantity) as quantity FROM vw_inventory_instock i
            WHERE i.location=$1 AND i.product=$2`,
            values: [location, product]
        }
        let rs = await this.pool.query(query);
        return (rs.rows[0].quantity || 0);
    }

    async get_instock_details(location, product){
        let rs = await this.pool.query({
            text: `SELECT l.*, o.name FROM wh_inventory_line l 
            JOIN wh_storer o ON l.owner = o.id
            WHERE l.location=$1 AND l.product=$2 AND l.qty_instock > 0 AND l.status=$3`,
            values: [location, product, this.line_status.RECEIVED.id]
        });
        return rs.rows;
    }

    /** Can check instock of all storers. Filter by owner? */
    async check_availability(warehouse, owner, product_ids){
        let rs = {};
        for(let product of product_ids){
            let instock = await this.count_instock(product, owner, warehouse);
            rs[product] = {
                instock,
            }
        }
        return rs;
    }

    async suggest_location(warehouse, owner, product_ids){
        let domains = [['location', '<>', 'NULL'], ['status', '=', this.line_status.RECEIVED.id]];
        if (warehouse){
            domains.push(['location.warehouse', '=', warehouse])
        }
        if (owner){
            domains.push(['owner', '=', owner]);
        }
        if (typeof product_ids == "number"){
            domains.push(['product', '=', product_ids])
        }else if (Array.isArray(product_ids)){
            domains.push(['product', 'IN', product_ids])
        }else{
            throw new Error("Product parameter missing");
        }
        let rs = await this.lines().search(domains, {
            //joins: [{to: 'wh.inventory', as: 'inv', by: 'inventory'}],
            includes: ['location'],
            fields: ['product', 'location.id'],
            distinct_on: 'product',
            orderBy: ['product', 'qty_instock', 'DESC']
        });
        return rs.map(r => {
            r.location = r.location_id;
            return r;
        });
    }

    async stats(){
        let query = {};
        if (this._user_can(auth.ALL_WAREHOUSE)){
            query = {
                text: `SELECT l.qty_base, i.planned_date, i.operation FROM wh_inventory_line l
                JOIN wh_inventory i ON l.inventory = i.id
                WHERE l.status=$1`,
                values: [this.line_status.NEW.id]
            }
        }else{
            query = {
                text: `SELECT l.qty_base, i.planned_date, i.operation FROM wh_inventory_line l 
                JOIN wh_inventory i ON l.inventory = i.id
                LEFT JOIN wh_warehouse_user u ON i.source = u.warehouse
                LEFT JOIN wh_warehouse_user u1 ON i.destination = u1.warehouse
                WHERE l.status=$1 AND (u.party IS NOT NULL AND u.party=$2) OR (u1.party IS NOT NULL AND u1.party=$2)`,
                values: [this.line_status.NEW.id, this.user.party_id]
            }
        }
        let rs = await this.pool.query(query);
        let r = {
            ship: {today: 0, next: 0},
            receive: {today: 0, next: 0},
        };
        for(let row of rs.rows){
            if (moment(row.planned_date).isBefore(moment().endOf('day'))){
                if (row.operation == 1 || row.operation == 5){
                    r['receive'].today += row.qty_base;
                }
                if (row.operation == 2 || row.operation == 5){
                    r['ship'].today += row.qty_base;
                }
            }else{
                if (row.operation == 1 || row.operation == 5){
                    r['receive'].next += row.qty_base;
                }
                if (row.operation == 2 || row.operation == 5){
                    r['ship'].next += row.qty_base;
                }
            }
        }
        let expiring = await this.pool.query({
            text: `SELECT SUM(l.qty_instock) as quantity FROM wh_inventory_line l 
            WHERE l.status = $1 AND l.expired_date IS NOT NULL AND l.expired_date <= $2`,
            values: [this.line_status.RECEIVED.id, moment().add(20, 'days').toDate()]
        });
        r.expiring = expiring.rows[0].quantity;
        return r;
    }

    /**
     * update obj.meta and return obj.meta
     * @param {*} obj 
     * @param {*} data 
     * @returns 
     */
    add_meta(obj, data){
        if (!obj.meta){
            obj.meta = data;
        }else{
            obj.meta = Object.assign(obj.meta, data)
        }
        return obj.meta;
    }

    async _ship_check_inv(inv, opts){
        if (opts && opts.owner == inv.owner){
            throw new Error('Hãy chọn chủ hàng khác');
        }
        if (! await this._check_permission(inv.source, auth.INV_SHIP)){
            throw new Error('Bạn không có quyền ' + auth.INV_SHIP.text);
        }
    }

    async _ship_check_line(line, inv){
        const Location = this.db.getModel("wh.location");
        const Unit = this.db.getModel('res.unit');
        if (!line.loc_from){
            throw new Error('Chưa chọn vị trí trong kho');
        }
        let location = await Location.findById(line.loc_from);
        if (location.warehouse != inv.source){
            throw new Error('Vị trí không hợp lệ');
        }
        let _line = await this.lines().findById(line.id, {
            includes: ['product'],
            fields: ['*', 'product.name', 'product.code', 'product.inv_issuable']
        });
        if (_line.inventory != inv.id){
            throw new Error('Invalid operation data');
        }
        if(!_line.product_inv_issuable && inv.operation !== this.operations.INTERNAL.id){
            throw new Error(`Sản phẩm ${_line.product_code}.${_line.product_name} không được phép xuất kho`);
        }
        if (line._approved === undefined || line._approved == '' || line._approved == null){
            line._approved = line.quantity;
        }
        if (line._approved <= 0 || isNaN(line._approved)){
            throw new Error('Không thể chọn số lượng nhỏ hơn hoặc bằng 0');
        }
        if (line.ship_date){
            if (!this._user_can(auth.INV_SELECT_DATE)){
                throw new Error('Bạn không được phép chọn ngày xuất');
            }
            if (moment(line.ship_date).isAfter(moment())){
                throw new Error("Không được chọn ngày tương lai");
            }
        }   


        let receiving_unit = await Unit.findById(line.unit);
        let receiving_qty = Unit.to_base_quantity(receiving_unit, line._approved);
        if (receiving_qty > _line.qty_base){
            throw new Error('Số lượng duyệt vượt quá dự kiến');
        }
        if (line._allocated){
            for(let a of line._allocated){
                let source = await this.lines().findById(a.id);
                if (source.location != line.loc_from){
                    throw new Error('Bad data');
                }
            }
        }
        line.qty_approved = receiving_qty;
        _line.status_text = this.line_status_text(_line.status);
        line._current = _line;
        return _line;
    }

    /**
     * Nhả hàng đang bị tạm giữ
     * @param {*} lines 
     * @param {*} opts 
     * @returns 
     */
    async release(lines, opts){
        let _client = await this.pool.connect();
        try {
            const Line = this.lines();
            const LineOut = this.db.getModel('wh.inventory.line.out');

            const History = this.db.getModel('wh.invt.history');
            let history = {
                who: this.user.username, category: 'inventory.release', action: 'Nhả hàng tạm giữ', inventory: 0,
                info: {lines: []}
            };

            await _client.query("BEGIN");

            for(let line of lines){
                let _line = await Line.findById(line.id, {_client, lock_update: true});
                if (history.inventory != 0 && history.inventory != _line.inventory){
                    throw new Error('Các dòng không thuộc cùng 1 phiếu');
                }
                history.inventory = _line.inventory;

                if (_line.status == this.line_status.PROPOSAL.id){
                    await Line.write({
                        id: _line.id,
                        status: this.line_status.NEW.id
                    }, {_client});
                    history.info.lines.push({id: _line.id, quantity: _line.qty_base})
                    let sources = await LineOut.search([['line', '=', _line.id]], {_client});
                    for(let s of sources){
                        //Nhả hàng tạm giữ, số lượng sẽ tăng, 
                        //nhưng vẫn phải update last_instock_date vì last_instock_date có thể đã bị đặt về 1 ngày nào đó
                        //do có xuất kho hết tồn sau khi đã tạm giữ.
                        let r = await _client.query({
                            text: `UPDATE ${Line.tableName} SET 
                                qty_instock=qty_instock::NUMERIC + $1,
                                last_instock_date=NOW() + INTERVAL '2000 year', 
                                updated_at=NOW() WHERE id=$2 RETURNING qty_instock as instock, qty_base`,
                            values: [s.quantity, s.line_source]
                        });
                        if (r.instock > r.qty_base){
                            //should never happen
                            throw new Error('E533: Invalid operation');
                        }
                    }
                    await LineOut.remove([['line', '=', _line.id]], {_client});
                }
            }
            await History.write(history, {_client});
            await _client.query("COMMIT");
        } catch (error) {
            await _client.query("ROLLBACK");
            throw error;
        } finally {
            _client.release();
        }
        return true;
    }

    async hold(id, lines, opts){
        //receive one or more lines.
        let inv = await this.findById(id);
        await this._ship_check_inv(inv, opts);

        //validate each line
        const Unit = this.db.getModel('res.unit');
        for(let line of lines){
            let _line = await this._ship_check_line(line, inv);
            //24: xuat doi chu hang
            if (_line.status != this.line_status.SHIPPABLE.id && 
                _line.status != this.line_status.NEW.id){
                throw new Error('Không thể tạm giữ dòng ở trạng thái ' + _line.status_text);
            }
            delete line.ship_date;
        }
        const History = this.db.getModel('wh.invt.history');
        let history = {
            who: this.user.username, category: 'inventory.hold', action: 'Tạm giữ hàng', inventory: id,
            info: {lines: []}
        };
        let changes = [];
        //try to ship each line. _fifo will make sure the instock is sufficient
        let _client = await this.pool.connect();
        try {
            for(let line of lines){
                try{
                    await _client.query("BEGIN");
                    let _line = line;
                    //need to read again from database to make sure data integrity
                    let _current = await this.lines().findById(line.id, {_client, lock_update: true});
                    if (_current.status != this.line_status.SHIPPABLE.id &&
                        _current.status != this.line_status.NEW.id){
                        throw new Error('Không thể tạm giữ ở trạng thái ' + this.line_status_text(_current.status));
                    }
                    if (line.qty_approved == _current.qty_base){
                        await this.lines().write({
                            id: line.id, 
                            status: this.line_status.PROPOSAL.id,
                            qty_approved: line.qty_approved,
                            loc_from: line.loc_from,
                        }, {_client});
                        _line = _current;
                        _line.loc_from = line.loc_from;
                        _line.qty_approved = line.qty_approved;
                    }else if (line.qty_approved < _current.qty_base){
                        let remain = round(_current.qty_base - line.qty_approved, 2);
                        let planned_unit = await Unit.findById(_current.unit);
                        
                        let qty_box = null;
                        let qty_box_remain = null;
                        if (_current.qty_box > 0){
                            let box_ratio = _current.qty_base / _current.qty_box;
                            qty_box = round(line.qty_approved / box_ratio, 2);
                            qty_box_remain = _current.qty_box - qty_box;
                        }
                        
                        //update old row quantity
                        await this.lines().write({
                            id: line.id, 
                            //status: line.status, do not change.
                            qty_approved: 0,
                            qty_base: remain, 
                            qty_box: qty_box_remain,
                            quantity: Unit.to_unit_quantity(planned_unit, remain)}, {_client});
                        let _new_line = Object.assign({}, _current);
                        delete _new_line.id;
                        _new_line.unit = line.unit;
                        _new_line.qty_base = line.qty_approved;
                        _new_line.qty_approved = line.qty_approved;
                        _new_line.quantity = line._approved;
                        _new_line.status = this.line_status.PROPOSAL.id;
                        _new_line.loc_from = line.loc_from;
                        _new_line.qty_box = qty_box;
                        let rs = await this.lines().write(_new_line, {_client});
                        _line = _new_line;
                        _line.id = rs.id;
                    }else{
                        throw new Error('Invalid quantity');
                    }
                    //neu được chỉ định trước.
                    if (line._allocated && line._allocated.length){
                        _line._allocated = line._allocated;
                        await this._allocated(inv, _line, {_client, hold: true});
                    }else{
                        //tu động lấy theo FIFO
                        await this._fifo(inv, _line, {_client, hold: true});
                    }
                    history.info.lines.push({id: _line.id, product: line.product_name,  quantity: _line.qty_approved});
                    await _client.query("COMMIT");
                    _client.emit('committed');
                }catch(e){
                    await _client.query("ROLLBACK");
                    //save history in case some lines are shipped.
                    if (history.info.lines.length > 0){
                        await History.write(history);
                    }
                    //push product back in queue?
                    throw e;
                }
            }    
        } catch (error) {
            throw error;
        } finally {
            _client.release();
        }
        await History.write(history);
        
        return true;
    }

    async ship(id, lines, opts){
        //receive one or more lines.
        let inv = await this.findById(id);
        const ALLOW_STATUS_NEW = inv.type == 24 || inv.operation == this.operations.INTERNAL.id;
        await this._ship_check_inv(inv, opts);

        //validate each line
        const Unit = this.db.getModel('res.unit');
        const effective_date = new Date();
        for(let line of lines){
            let _line = await this._ship_check_line(line, inv);
            //24: xuat doi chu hang
            //xuat doi chu hang hoac dieu chuyen noi bo co the xuat truc tiep tu trang thai moi
            //hoac cho xuat kho.
            if (_line.status != this.line_status.PROPOSAL.id && 
                _line.status != this.line_status.SHIPPABLE.id && 
                !(ALLOW_STATUS_NEW && _line.status == this.line_status.NEW.id)){
                    throw new Error('Không thể xuất kho dòng ở trạng thái: ' + _line.status_text);
            }
            if (line.ship_date){
                //xuat phai la cuoi ngay de tranh bi am
                line.ship_date = moment(line.ship_date).endOf('day').toDate();
            } else {
                line.ship_date = effective_date;
            }
        }

        const History = this.db.getModel('wh.invt.history');
        let history = {
            who: this.user.username, category: 'inventory.ship', action: 'Xuất hàng', inventory: id,
            info: {lines: []}
        };
        let changes = [];
        //try to ship each line. _fifo will make sure the instock is sufficient
        let _client = await this.pool.connect();
        try {
            const LineOut = this.lines_out();
            const Line = this.lines();
            const Product = this.db.getModel('product');
            for(let line of lines){
                try{
                    await _client.query("BEGIN");
                    if (inv.type == 24){
                        //update metadata
                        await super.write({
                            id: inv.id, 
                            meta: this.add_meta(inv, {received_owner: opts.owner})
                        }, {_client});
                    }
                    let _line = line;
                    //need to read again from database to make sure data integrity
                    let _current = await this.lines().findById(line.id, {_client, lock_update: true});
                    let planned_unit = await Unit.findById(_current.unit);

                    if (_current.status == this.line_status.PROPOSAL.id){
                        //Cần phải cập nhật updated_at của các dòng nhập vào
                        //để đảm bảo tính tồn đầu chuẩn.
                        //TODO: Hiện tại, nếu tạm giữ mà không chọn ngày xuất và đến đây chọn lại ngày
                        //xuất thì do ở đây không kiểm tra ngày nhập nên có thể xuất trước khi nhập.
                        //cân nhắc việc check thêm ở đây.
                        await this.lines().write({
                            id: line.id, 
                            status: this.line_status.SHIPPED.id,
                            ship_date: line.ship_date,
                        }, {_client});
                        await this._update_source_instock_date(line.id, _client);
                    }else{
                        if (_current.status != this.line_status.SHIPPABLE.id &&
                            !(ALLOW_STATUS_NEW && _current.status == this.line_status.NEW.id)){
                            throw new Error('Không thể xuất kho ở trạng thái ' + this.line_status_text(_current.status));
                        }
                        if (line.qty_approved == _current.qty_base){
                            await this.lines().write({
                                id: line.id, 
                                status: this.line_status.SHIPPED.id,
                                qty_approved: line.qty_approved,
                                loc_from: line.loc_from,
                                ship_date: line.ship_date,
                                org_line_id: line.id,
                            }, {_client});
                            _line = _current;
                            _line.ship_date = line.ship_date;
                            _line.loc_from = line.loc_from;
                            _line.qty_approved = line.qty_approved;
                        }else if (line.qty_approved < _current.qty_base){
                            let remain = round(_current.qty_base - line.qty_approved, 2);
                            let qty_box = null;
                            let qty_box_remain = null;
                            if (_current.qty_box > 0){
                                let box_ratio = _current.qty_base / _current.qty_box;
                                qty_box = round(line.qty_approved / box_ratio, 2);
                                qty_box_remain = _current.qty_box - qty_box;
                            }
                            
                            //update old row quantity
                            await this.lines().write({
                                id: line.id, 
                                //status: line.status, do not change.
                                qty_approved: 0,
                                qty_base: remain, 
                                qty_box: qty_box_remain,
                                quantity: Unit.to_unit_quantity(planned_unit, remain)}, {_client});
                            let _new_line = Object.assign({}, _current);
                            delete _new_line.id;
                            _new_line.unit = line.unit;
                            _new_line.qty_base = line.qty_approved;
                            _new_line.qty_approved = line.qty_approved;
                            _new_line.quantity = line._approved;
                            _new_line.status = this.line_status.SHIPPED.id;
                            _new_line.loc_from = line.loc_from;
                            _new_line.ship_date = line.ship_date;
                            _new_line.qty_box = qty_box;
                            _new_line.org_line_id = _current.id;
                            let rs = await this.lines().write(_new_line, {_client});
                            _line = _new_line;
                            _line.id = rs.id;
                        }else{
                            throw new Error('Invalid quantity');
                        }
                        //neu được chỉ định trước.
                        if (line._allocated && line._allocated.length){
                            _line._allocated = line._allocated;
                            await this._allocated(inv, _line, {_client});
                        }else{
                            //tu động lấy theo FIFO
                            await this._fifo(inv, _line, {_client});
                        }
                    }

                    /**
                     * Trong trường hợp điều chuyển nội bộ, lấy giá và hạn sử dụng từ 
                     * nguồn.
                     * Nếu nguồn có nhiều ngày khác nhau thì phải tách dòng.
                     * 
                     * 18.06.2022 issue 6850: Lấy giá như bình thường, không sử dụng giá từ nguồn.
                     * 
                     * 28.07.2022 issue 6870: Đúng ra chỉ bỏ lấy giá thôi nhưng comment cả block
                     * nên bị mất hạn sử dụng.
                     */
                    if (inv.operation == this.operations.INTERNAL.id){
                            //get price from sources
                            let sources = await LineOut.search([['line', '=', _line.id]], {
                                joins: [{
                                    to: 'wh.inventory.line', as: 's', by: 'line_source'
                                }],
                                fields: ['*', 's.price', 's.mfg_date', 's.expired_date'],
                                _client,
                            });
                            //giữ batch_id khi điều chuyển nội bộ.
                            let line_update = {
                                id: _line.id
                            }
                            let product = await Product.findById(_line.product);
                            //tinh gia. tinh gia trung binh nhap
                            // if (!_line.price){
                            //     let cost = sources.reduce((prev, line) => {
                            //         return prev + (line.quantity * line.s_price);
                            //     }, 0);
                            //     let price = cost / _line.qty_base;
                            //     if (!price){
                            //         price = product.list_price;
                            //     }
                            //     line_update.price = price;
                            //     _line.price = price;  
                            // }
                            //buộc phải tách dòng nếu có nhiều hạn sử dụng khác nhau
                            let by_dates = {};
                            for(let i=0; i<sources.length; i++){
                                let s = sources[i];
                                //Nếu lô khác nhau thì cũng tách để bảo toàn số lô.
                                let key = `${s.batch_id}-${s.s_mfg_date ? moment(s.s_mfg_date).format('DD/MM/YYYY') : ''}-${s.s_expired_date ? moment(s.s_expired_date).format('DD/MM/YYYY') : ''}`;
                                if (by_dates[key]){
                                    by_dates[key].quantity += s.quantity;
                                    by_dates[key].map.push(s.line_source);
                                }else{
                                    by_dates[key] = {
                                        batch_id: s.batch_id,
                                        quantity: s.quantity,
                                        mfg_date: s.s_mfg_date,
                                        exp_date: s.s_expired_date,
                                        map: [s.line_source]
                                    }
                                }
                            }
                            by_dates = Object.values(by_dates);
                            if (by_dates.length == 1){
                                line_update.mfg_date = by_dates[0].mfg_date;
                                line_update.expired_date = by_dates[0].exp_date;
                                line_update.batch_id = by_dates[0].batch_id;
                            }else if (by_dates.length > 1){
                                line_update.mfg_date = by_dates[0].mfg_date;
                                line_update.expired_date = by_dates[0].exp_date;
                                //tách số lượng
                                line_update.qty_base = by_dates[0].quantity;
                                line_update.qty_approved = line_update.qty_base;
                                line_update.qty_box = round(line_update.qty_base / product.items_per_box, 2);
                                line_update.quantity = Unit.to_unit_quantity(planned_unit, line_update.qty_base);
                                line_update.batch_id = by_dates[0].batch_id;

                                for(let i=1; i<by_dates.length; i++){
                                    let splitted = Object.assign({}, _line);
                                    splitted.org_line_id = splitted.id;
                                    delete splitted.id;
                                    splitted.status = this.line_status.SHIPPED.id;
                                    splitted.mfg_date = by_dates[i].mfg_date;
                                    splitted.expired_date = by_dates[i].exp_date;
                                    splitted.qty_base = by_dates[i].quantity;
                                    splitted.qty_approved = splitted.qty_base;
                                    splitted.quantity = Unit.to_unit_quantity(planned_unit, splitted.qty_base);
                                    splitted.qty_box = round(splitted.qty_base / product.items_per_box, 2);
                                    splitted.ship_date = line.ship_date;
                                    splitted.batch_id = by_dates[i].batch_id;
                                    let sline = await Line._write(splitted, {_client});
                                    //move source map to this new line
                                    for(let m of by_dates[i].map){
                                        await LineOut.change_line({line_source: m, line: _line.id}, sline.id, {_client});
                                    }
                                }
                            }
                            await Line._write(line_update, {_client});
                    }
                    history.info.lines.push({id: _line.id, product: line.product_name,  quantity: _line.qty_approved});
                    changes.push(_line);
                    await _client.query("COMMIT");
                    _client.emit('committed');
                }catch(e){
                    await _client.query("ROLLBACK");
                    //save history in case some lines are shipped.
                    if (history.info.lines.length > 0){
                        await History.write(history);
                    }
                    throw e;
                }
            }  
            //update status to shipped or partly shipped
            await this._update_status(inv);
            await History.write(history);  
        } catch (error) {
            this.log.error({stack: error.stack, category: 'inv.error'}, error.message);
            throw error;
        } finally {
            _client.release();
        }
        
        //trong truong hop xuat doi chu hang
        if (inv.type == 24){
            this.log.info(inv, "tạo phiếu nhập đổi chủ hàng");
            try {
                opts = opts || {};
                let inv_receive = {
                    source: inv.destination,
                    destination: inv.source,
                    reference: inv.code,
                    planned_date: inv.planned_date,
                    notes: inv.notes,
                    operation: this.operations.RECEIVE.id,
                    state: 1,
                    owner: opts.owner,
                    supplier: 1,
                    type: 14,   
                    lines: [],     
                    meta: {
                        original_owner: inv.owner,
                        original_inv: inv.id,
                    }  
                }
                for(let l of changes){
                    let source = await this.lines_out().search([['line', '=', l.id]]);
                    let source_lines = await this.lines().search([['id', 'IN', source.map(s => s.line_source)]]);
                    for(let sl of source_lines){
                        let src = source.find(s => s.line_source == sl.id);
                        //can save a little performance here if we cache the unit.
                        let unit = await Unit.findById(l.unit);
                        sl.unit = l.unit;
                        sl.quantity = Unit.to_unit_quantity(unit, src.quantity);
                        sl.batch_id = sl.batch_id || sl.id;
                        delete sl.id;
                        delete sl.receive_date;
                        inv_receive.lines.push(sl);
                    }
                }
                this.log.info(inv_receive, "phiếu nhập");
                //save
                //lấy instance với context là admin để có thể tạo phiếu và nhận với bất kì kho và chủ hàng nào.
                //nếu dùng this thì user hiện tại phải có quyền với cả 2 chủ hàng.
                const Inv = this.db.getModel('wh.inventory', {user: Object.assign({}, this.user, {admin: true})});
                let rs = await Inv.write(inv_receive);
                let lines = await this.lines().search([['inventory', '=', rs.id]]);
                await Inv.receive(rs.id, lines);
                inv_receive = await this.findById(rs.id);
                //create notification
                const Map = this.db.getModel('wh.warehouse.user');
                const Noti = this.db.getModel('sys.notification');
                let users = await Map.users(inv_receive.destination, inv_receive.owner);
                for(let user of users){
                    //kho biet tai sao nhung mot so mapping khong co user id.
                    if (!user.u_id) continue;
                    await Noti.write({
                        message: `Kho ${user.wh_name} phát sinh đơn đổi chủ hàng: ${inv_receive.code}`,
                        receiver: user.u_id,
                        is_read: false,
                        target_url: '#',
                        meta: {
                            oid: 'wh.warehouse.' + inv_receive.destination,
                            url: {name: 'wh-inv-form', params: {operation: 'auto', id: inv_receive.id}}
                        }
                    })
                }
            } catch (error) {
                this.log.error({stack: error.stack, detail: error.message}, 'Lỗi tạo phiếu nhập đổi chủ hàng');
                this.db.log(this.user.username, 'Lỗi khi tạo phiếu nhập từ chủ hàng khác', 'wh.inventory', {
                    message: error.message,
                    stack: error.stack
                }, inv.id);
            }
        }
        return true;
    }
    async history_return(args){
        const History = this.db.getModel('wh.invt.history');
        let rorder = await this.findById(args.return_id)
        let history = {
            who: this.user.username, category: 'inventory.return', action: 'Tạo phiếu trả hàng ' + rorder.code, inventory: args.id,
            info: {
                return_id: args.return_id
            }
        };
        return History.write(history);
    }
    async _force_status(id, status, options){
        return super.write({id, status}, options);
    }
    async _update_status(inv, options){
        let query = {
            text: `SELECT COUNT(*) as total, status FROM ${this.lines().tableName} WHERE inventory=$1 GROUP BY status`,
            values: [inv.id]
        }
        let pool = options && options._client ? options._client : this.pool;
        let rs = await pool.query(query);
        let _new = 0, _shipped = 0, _received = 0, total = 0;
        for(let r of rs.rows){
            r.total = parseInt(r.total);
            switch (r.status){
                case this.line_status.NEW.id: _new = r.total; break;
                case this.line_status.SHIPPED.id: _shipped = r.total; break;
                case this.line_status.RECEIVED.id: _received = r.total; break;
                case this.line_status.CANCELED.id:
                    continue;
            }
            total += r.total;
        }
        let status = inv.status;
        let object = {id: inv.id}
        if (_received >= total){
            status = this.statuses.COMPLETED;
            object.effective_date = new Date();
        }else if (_received > 0){
            status = this.statuses.IN_RECEIVING;
        }else if (_shipped >= total) {
            status = this.statuses.SHIPPED;
            object.effective_date = new Date();
        }else if (_shipped > 0){
            status = this.statuses.PARTLY_SHIPPED;
        }else if (_new > 0){
            //no changes?
        }else if (_new == 0){
            status = this.statuses.SHIPPABLE;
        }
        if (status.id != inv.status && 
            inv.status != this.statuses.COMPLETED.id && 
            inv.status != this.statuses.PROPOSAL.id && 
            inv.status != this.statuses.CANCELLED.id){
                object.status = status.id;
                return super.write(object, options);
        }
        return inv;
    }
    _fifo_key(line, location){
        return `whfifo:${line.owner}:${line.product}:${location}`;
    }

    //Cập nhật ngày tồn kho cuối cùng. Hiện tại đang dùng trường updated_at
    //tương lai có thể dùng 1 trường riêng cho mục đích này.
    //Có thể dùng ship_date để thay cho NOW(). Nhưng như vậy sẽ phải so sánh ship_date với updated_at. 
    //Và chỉ update nếu ship_date > updated_at. Việc này sẽ làm phức tạp hơn.
    //Do ship_date và updated_at luôn < NOW(), nên sẽ dùng NOW().
    async _update_source_instock_date(id, _client){
        return _client.query({
            text: `UPDATE ${this.lines().tableName} SET 
            updated_at=NOW(),
            last_instock_date= CASE 
                WHEN qty_instock <= 0 THEN NOW() 
                ELSE NOW() + INTERVAL '2000 year' 
            END
            WHERE id IN (SELECT line_source FROM wh_inventory_line_out WHERE line = $1)`,
            values: [id]
        });
    }

    /** Auto assigned product by FIFO */
    async _fifo(inv, line, options){
        let candidates = [];
        try{
            /**
             * 29/07/2025: Chỉ lấy tồn kho trước ngày xuất. Khi tạm giữ thì không có ship_date, nên cần lấy ngày hiện tại
             */
            candidates = await this.lines().search([['owner', '=', line.owner],
                                                    ['product', '=', line.product], 
                                                    ['qty_instock', '>=', 0.00001], 
                                                    ['location', '=', line.loc_from],
                                                    ['receive_date', '<=', line.ship_date || new Date()]
                                                ], 
                {
                    orderBy: ['expired_date', 'receive_date', 'asc']
                }
            );

            let update_sql = `UPDATE ${this.lines().tableName} SET 
            qty_instock=qty_instock::NUMERIC - $1, 
            updated_at=NOW(),
            last_instock_date= CASE 
                WHEN qty_instock::NUMERIC - $1 <= 0 THEN NOW() 
                ELSE last_instock_date 
            END
            WHERE id=$2 RETURNING qty_instock as instock`;
            let sql_round = `UPDATE ${this.lines().tableName} SET qty_instock=0, last_instock_date=NOW(), updated_at=NOW() WHERE id=$1`;
            //không cập nhật last_instock_date đối với tạm giữ
            //TODO: trong trường hợp thao tác là xuất kho, nhưng tồn đang bị tạm giữ 1 phần thì sẽ bị cập nhật
            //sai thông tin ngày tồn cuối. Để xử lý việc này thì cần check xem candidate có đang bị tạm giữ hay không.
            //sẽ khá nặng.
            //Hiện tại thì thông tin sẽ được cập nhật lại sau khi xuất kho hoặc nhả hàng.
            if (options.hold){
                update_sql = `UPDATE ${this.lines().tableName} SET 
                qty_instock=qty_instock::NUMERIC - $1, 
                updated_at=NOW()
                WHERE id=$2 RETURNING qty_instock as instock`;
                sql_round = `UPDATE ${this.lines().tableName} SET qty_instock=0, updated_at=NOW() WHERE id=$1`;
            }

            let total_instock = candidates.reduce((t, l) => { return t + l.qty_instock;}, 0);
            if (total_instock < line.qty_approved){
                throw new Error('Số lượng tồn kho không đủ');
            }
            let total = line.qty_approved;
            for(let candidate of candidates){
                let take = round(Math.min(candidate.qty_instock, total), 4);
                if (isNaN(take) || take == null || take == '' || take <= 0){
                    throw new Error('E1003 Invalid take number');
                }
                let result = await options._client.query({
                    text: update_sql,
                    values: [take, candidate.id]
                });
                result = result.rows[0];
                if (!result){
                    throw new Error('E101: Có lỗi xảy ra, vui lòng thử lại sau.');
                }
                //trường hợp còn thừa quá nhỏ thì làm tròn xuống 0.
                //đây là do sai số tính toán chứ không phải là tồn thật.
                if (result.instock != 0 && Math.abs(result.instock) <= 0.00001 ){
                    await options._client.query({
                        text: sql_round,
                        values: [candidate.id]
                    });
                    result.instock = 0;
                }
                if (result.instock < 0){
                    //try to refine the number at most 3 times
                    let change = round(result.instock, 4);
                    for(let i=0; i<3; i++){
                        let retry_rs = await options._client.query({
                            text: update_sql,
                            values: [change, candidate.id]
                        });
                        take += change;
                        change = retry_rs.rows[0].instock; 
                        if (change >= 0){
                            break;
                        }
                    }
                    if (change < 0){
                        throw new Error('E1002 Có lỗi khi xuất kho. Vui lòng thử lại');
                    }
                }
                if (isNaN(take) || take == null || take == ''){
                    throw new Error('E1003 Invalid take number');
                }
                await this.lines_out().write({
                    line: line.id, 
                    line_source: candidate.id, 
                    quantity: take,
                    batch_id: candidate.batch_id,
                }, options);
                
                //javascript math is wierd. round to ignore faction error.
                total = round(total - take, 4);
                if (total <= 0){
                    //we take enough
                    break;
                }
            }
            if (total > 0){
                //somebody take some while we are working.
                this.log.error({line, total, take}, "Số lượng tồn không đủ sau khi bắt đầu")
                throw new Error("E1001 Số lượng tồn kho không đủ. PID: " + line.product);
            }
            return true;
        }catch(e){
            throw e;
        }
    }

    /**
     * Ship product from pre allocated location.
     * @param {*} inv 
     * @param {*} line 
     * @param {*} options 
     */
    async _allocated(inv, line, options){
        let allocated = line._allocated; // [{id: , qty_base: }]
        let total = round(allocated.reduce((s, i) => { return s + i.qty_select}, 0), 4);
        if (total != line.qty_approved){
            throw new Error('E101: Bad data');
        }
        let sql = `UPDATE ${this.lines().tableName} SET 
        qty_instock=qty_instock::NUMERIC - $1, 
        updated_at=NOW(),
        last_instock_date= CASE 
            WHEN qty_instock::NUMERIC - $1 <= 0 THEN NOW() 
            ELSE last_instock_date 
        END
        WHERE id=$2 RETURNING qty_instock as instock`;
        if (options.hold){
            sql = `UPDATE ${this.lines().tableName} SET 
            qty_instock=qty_instock::NUMERIC - $1, 
            updated_at=NOW()
            WHERE id=$2 RETURNING qty_instock as instock`;
        }
        for(let sl of allocated){
            let source = await this.lines().findById(sl.id, options);
            if (source.owner != line.owner){
                throw new Error('Không thể xuất hàng của chủ hàng khác');
            }
            if (source.product != line.product){
                this.log.error('Sản phẩm nguồn khác sản phẩm xuất');
                throw new Error('Dữ liệu không hợp lệ');
            }
            if (line.ship_date && source.receive_date > line.ship_date){
                throw new Error('Không thể xuất trước khi nhập kho');
            }
            let result = await options._client.query({
                text: sql,
                values: [sl.qty_select, sl.id]
            });
            await this.lines_out().write({
                line: line.id, 
                line_source: sl.id, 
                quantity: sl.qty_select,
                batch_id: source.batch_id,
            }, options);
            result = result.rows[0];
            if (result.instock < 0){
                throw new Error('Không thể xuất vượt giới hạn');
            }
        }
        //if everything is ok. update queue
        for(let sl of allocated){
            this.sync_instock_queue(sl.id, options);
        }
        return {
            candidates: allocated,
        };
    }

    async _push_in_queue(inv, line){
        return;
    }

    async sync_instock_queue(line_id, options){
        return;
    }

    async _sync_fifo_queue(line){
        return;
    }

    async receive(id, lines){
        //receive one or more lines.
        let inv = await this.findById(id);
        if (inv.operation == this.operations.SHIP.id){
            if (! await this._check_permission(inv.source, auth.INV_RECEIVE)){
                throw new Error('Bạn không có quyền thực hiện');
            }
        }else{
            if (! await this._check_permission(inv.destination, auth.INV_RECEIVE)){
                throw new Error('Bạn không có quyền thực hiện');
            }
        }
        const History = this.db.getModel('wh.invt.history');
        let history = {
            who: this.user.username, category: 'inventory.receive', action: 'Nhận hàng', inventory: id,
            info: {lines: []}
        };
        //validate each line
        let lines_update = [];
        let lines_new = [];
        const Unit = this.db.getModel('res.unit');
        const Location = this.db.getModel("wh.location");
        const effective_date = new Date();
        for(let line of lines){
            if (!line.location){
                throw new Error('Chưa chọn vị trí trong kho');
            }
            let receiving_unit = await Unit.findById(line.unit);
            let qty_receiving = 0;
            let _line = await this.lines().findById(line.id, {
                includes: ['product'],
                fields: ['*', 'product.name', 'product.code', 'product.inv_receivable'],
                _get_oem_price: true,
            });
            if (line._approved === undefined || line._approved == '' || line._approved == null){
                line._approved = line.quantity;
                qty_receiving = _line.qty_base;
            } else {
                qty_receiving = Unit.to_base_quantity(receiving_unit, line._approved);
                if (qty_receiving > _line.qty_base){
                    throw new Error('Không thể nhập quá số lượng dự kiến');
                }
            }
            if (line._approved <= 0 || isNaN(line._approved)){
                throw new Error('Không thể chọn số lượng nhỏ hơn hoặc bằng 0');
            }
            let location = await Location.findById(line.location);
            if (location.warehouse != inv.destination){
                throw new Error('Vị trí không hợp lệ');
            }
            history.info.lines.push({id: line.id, product: _line.product_name,  quantity: line._approved});
            if (_line.inventory != id){
                throw new Error('Invalid operation data');
            }
            if (line.receive_date){
                if (!this._user_can(auth.INV_SELECT_DATE)){
                    throw new Error('Bạn không được phép chọn ngày nhập');
                }
                if (moment(line.receive_date).isAfter(moment())){
                    throw new Error("Không được chọn ngày trong tương lai");
                }
            }
            if(!_line.product_inv_receivable && inv.operation !== this.operations.INTERNAL.id){
                throw new Error(`Sản phẩm ${_line.product_code}.${_line.product_name} không được phép nhập kho`);
            }
            //truong hop la phieu xuat kho, khong the nhan truoc khi ship;
            if (inv.operation == this.operations.SHIP.id || inv.operation == this.operations.INTERNAL.id){
                if (_line.status != this.line_status.SHIPPED.id){
                    throw new Error('Không thể nhận hàng thuộc trạng thái hiện tại');
                }
            }else{
                if (_line.status != this.line_status.NEW.id){
                    throw new Error('Không thể cập nhật dòng trạng thái không phải: ' + this.line_status.NEW.text);
                }
            }
            //let unit = await Unit.findById(line.unit);
            //line.qty_approved = Unit.to_base_quantity(unit, line._approved);

            //nếu user chọn số lô, thì phải kiểm tra và điều chỉnh thông tin theo
            //số lô.
            if (line.batch_id && line.batch_id != line.id){
                let batch_line = await this.lines().first([['id', '=', line.batch_id]]);
                if (!batch_line){
                    throw new Error('Không tìm thấy số lô: ' + batch_id);
                }
                line.expired_date = batch_line.expired_date;
                line.mfg_date = batch_line.mfg_date;
                line.best_before_date = batch_line.best_before_date;
            }
            if (qty_receiving == _line.qty_base){
                line.batch_id = line.batch_id || _line.batch_id || line.id;
                lines_new.push({
                    id: line.id, 
                    qty_approved: _line.qty_base,
                    qty_instock: _line.qty_base,
                    product: _line.product,
                    location: line.location,
                    expired_date: line.expired_date,
                    mfg_date: line.mfg_date,
                    best_before_date: line.best_before_date,
                    receive_date: line.receive_date || effective_date,
                    status: this.line_status.RECEIVED.id,
                    //Số lô tự sinh, bằng chính id của dòng đó
                    batch_id: line.batch_id,
                    org_line_id: line.id,
                });
            }else if (qty_receiving < _line.qty_base){
                let planned_unit = line.unit == _line.unit ? receiving_unit : await Unit.findById(_line.unit);
                let remain = _line.qty_base - qty_receiving;
                let update = {id: line.id, qty_base: remain, quantity: Unit.to_unit_quantity(planned_unit, remain)};
                if (_line.status == this.line_status.SHIPPED.id){
                    update.qty_approved = remain;
                }

                let qty_box = null;
                let qty_box_remain = null;
                if (_line.qty_box > 0){
                    let box_ratio = _line.qty_base / _line.qty_box;
                    qty_box = round(remain / box_ratio, 2);
                    qty_box_remain = _line.qty_box - qty_box;
                    update.qty_box = qty_box;
                }

                lines_update.push(update);
                let _new = Object.assign({}, _line);
                delete _new.id;
                _new.qty_base = qty_receiving;
                _new.qty_instock = qty_receiving;
                _new.qty_approved = qty_receiving;
                _new.quantity = line._approved;
                _new.status = this.line_status.RECEIVED.id;
                _new.unit = line.unit;
                _new.location = line.location;
                _new.mfg_date = line.mfg_date;
                _new.expired_date = line.expired_date;
                _new.best_before_date = line.best_before_date;
                _new.qty_box = qty_box_remain;
                //vẫn dùng số lô của dòng gốc.
                _new.batch_id = line.batch_id;
                _new.org_line_id = line.id;
                if (!_new.receive_date){
                    _new.receive_date = effective_date;
                }
                lines_new.push(_new);
            }else{
                throw new Error('Số lượng duyệt vượt quá dự kiến');
            }
        }
        const Lines = this.lines();
        let _client = await this.pool.connect();
        try{
            //update all or none
            await _client.query("BEGIN");
            for(let line of lines_new){
                //Đánh dấu ngày mà tồn kho chưa dùng hết.
                //Sử dụng để tính tồn đầu của một ngày.
                //Hệ thống sẽ hoạt động đúng nếu tồn kho được xuất hết sau 2400 năm.
                //trường hợp xấu nhất thì sẽ sai báo cáo nhập xuất tồn. Nó chỉ xảy ra sau ít nhất
                //2400 năm.
                line.last_instock_date = moment().add(2400, 'year');
                let r = await Lines.write(line, {_client});
                line.id = r.id;
                if (!line.batch_id){
                    await Lines._write({
                        id: r.id,
                        batch_id: r.id
                    }, {_client});
                }
            }
            //new_lines status are new, do not need to save in history.
            for(let line of lines_update){
                await Lines.write(line, {_client});
            }
            await this._update_status(inv, {_client});
            await History.write(history, {_client});
            await _client.query("COMMIT");
            _client.emit('committed');
        }catch(e){
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }

        //lines_update is the lines with status is new. does not need to handle those
        for(let line of lines_new){
            this._push_in_queue(inv, line).catch(e => {
            });
        }
        return true;
    }

    async shippable(id, lines){
        //receive one or more lines.
        let inv = await this.findById(id);
        //validate each line
        let new_lines = [];
        const History = this.db.getModel("wh.invt.history");
        let history = {
            who: this.user.username,
            category: "inventory.shippable",
            action: "Chuyển trạng thái: Chờ xuất kho",
            inventory: id,
            info: {lines:[]},
        };
        for(let line of lines){
            let _line = await this.lines().findById(line.id, {
                includes: ['product'],
                fields: ['*', 'product.name', 'product.code', 'product.inv_issuable']
            });
            if (_line.inventory != id){
                throw new Error('Invalid operation data');
            }
            if (_line.status != this.line_status.NEW.id){
                throw new Error('Không thể cập nhật dòng trạng thái không phải: ' + this.line_status.NEW.text);
            }
            if(!_line.product_inv_issuable){
                throw new Error(`Sản phẩm ${_line.product_code}.${_line.product_name} không được phép xuất kho`);
            }
            new_lines.push({
                id: _line.id,
                status: this.line_status.SHIPPABLE.id
            });
            history.info.lines.push({id: _line.id, product: _line.product_name, quantity: _line.quantity})
        }
        //hay kho di?
        if (inv.operation == this.operations.SHIP.id){
            if (! await this._check_permission(inv.source, auth.INV_SHIPPABLE)){
                throw new Error('Bạn không có quyền thực hiện');
            }
        }else{
            if (! await this._check_permission(inv.destination, auth.INV_SHIPPABLE)){
                throw new Error('Bạn không có quyền thực hiện');
            }
        } 
        let _client = await this.pool.connect();      
        try{
            //update all or none
            await _client.query("BEGIN");
            await History.write(history, {_client});
            for(let line of new_lines){
                await this.lines().write(line, {_client});
            }
            await this._update_status(inv, {_client});
            await _client.query("COMMIT");
            _client.emit('committed');
            return true;
        }catch(e){
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }
    }
    async _write_note(id, content, client) {
        let Notes = this.db.getModel("res.notes", this.context);
        return await Notes.write(
          {
            oid: "wh.inventory:" + id,
            content,
          },
          { _client: client }
        );
      }
  
      
    async cancel(id, lines){
        //receive one or more lines.
        let inv = await this.findById(id);
        //validate each line
        let new_lines = [];
        const History = this.db.getModel("wh.invt.history");
        let history = {
            who: this.user.username,
            category: 'inventory.write',
            action: `Hủy dòng`,
            inventory: id,
            info: {lines:[]},
          };
        for(let line of lines){
            let _line = await this.lines().findById(line.id, {
                includes: ['product'],
                fields: ['*', 'product.name']
            });
            if (_line.inventory != id){
                throw new Error('Invalid operation data');
            }
            if (_line.status != this.line_status.NEW.id &&
                _line.status != this.line_status.SHIPPABLE.id){
                throw new Error('Không thể hủy dòng ở trạng thái hiện tại');
            }
            new_lines.push({
                id: _line.id,
                status: this.line_status.CANCELED.id
            });
            history.info.lines.push({id: _line.id, product: _line.product_name, quantity: _line.quantity})
        } 
        //hay kho di?
        if (inv.operation == this.operations.SHIP.id){
            if (! await this._check_permission(inv.source, auth.DELETE)){
                throw new Error('Bạn không có quyền thực hiện');
            }
        }else{
            if (! await this._check_permission(inv.destination, auth.DELETE)){
                throw new Error('Bạn không có quyền thực hiện');
            }
        }
        let _client = await this.pool.connect();
        try{
            //update all or none
            await _client.query("BEGIN");
            await History.write(history, {_client});
            for(let line of new_lines){
                await this.lines().write(line, {_client});
            }
            await this._update_status(inv, {_client});          
            await _client.query("COMMIT");
            _client.emit('committed');
            return true;
        }catch(e){
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }
    }

    //limitation with api call
    //1. source and dest of each operation //check o ham write binh thuong
    //2. note type
    //3. owner
    //4. status
    /**
     * Owner do it himself
     * @param {*} data 
     */
    async o_ship(data){
        data.operation = this.operations.SHIP.id;
        data.type = 20;//xuat ban. xem trong dinh nghia ben tren.
        const Warehouse = this.db.getModel('wh.warehouse');
        let blh = await Warehouse.search([['type', '=', 'blackhole']]);
        data.destination = blh[0].id;
        delete data.carrier;
        if (data.meta){
            data.meta = {
                prs_code: data.meta.prs_code,
                btcom_v3_code: data.reference,
            }
        }else{
            data.meta = {
                prs_code: '', 
                btcom_v3_code: data.reference,
            };
        }
        //handle customer, address in case of api call
        if (data.buyer && !data.buyer.id){
            if (!data.buyer.shipto){
                data.buyer.shipto = 1;
            }
            if (!data.buyer.customer){
                const Customer = this.db.getModel('wh.customer');
                let party = await Customer.first([['code', '=', data.buyer.code]]);
                if (!party){
                    party = await Customer.first([['contact_number', '=', data.buyer.phone]]);
                }
                if (party){
                    data.buyer.customer = party.id;
                    data.buyer.shipto = party.address || 1;
                }else{
                    data.buyer.customer = 1;
                }
            }
        }
        const Product = this.db.getModel('product');
        for(let line of data.lines){
            let product;
            if (line.product){
                product = await Product.first([['id', '=', line.product]], {include_base_unit: true});
            }else if (line.product_code){
                product = await Product.first([['code', '=', line.product_code]], {include_base_unit: true});
                if (product){
                    line.product = product.id;
                    line.unit = product.base_unit.id;
                }
            }
            if (!product){
                throw new ApiError(`Không có sản phẩm ${line.product_code}`);
            }

            if (!product.inv_issuable){
                throw new ApiError(`Sản phẩm ${product.code}.${product.name} không được phép xuất kho`);
            }
            if (!line.unit){
                line.unit = product.base_unit.id;
            }
            if (!line.unit || line.unit == 0){
                throw new ApiError(`${product.code} Không có đơn vị cơ bản`);
            }
        }
        return this.write(data, {
            _shippable: true //dat trạng thái của các dòng là "chờ xuất kho" ngay khi mới tạo
        });
    }

    //limitation with api call
    //1. source and dest of each operation //check o ham write binh thuong
    //2. note type
    //3. owner
    //4. status
    /**
     * Owner do it himself
     * @param {*} data 
     */
     async o_receive(data){
        data.operation = this.operations.RECEIVE.id;
        data.type = 12;//Nhập trả lại
        const Warehouse = this.db.getModel('wh.warehouse');
        let blh = await Warehouse.search([['type', '=', 'blackhole']]);
        data.source = blh[0].id;
        delete data.carrier;
        data.meta = {
            prs_code: '', 
            btcom_v3_code: data.reference,
        };
        //handle customer, address in case of api call
        if (data.buyer && !data.buyer.id){
            if (!data.buyer.shipto){
                data.buyer.shipto = 1;
            }
            if (!data.buyer.customer){
                const Customer = this.db.getModel('wh.customer');
                let party = await Customer.first([['code', '=', data.buyer.code]]);
                if (!party){
                    party = await Customer.first([['contact_number', '=', data.buyer.phone]]);
                }
                if (party){
                    data.buyer.customer = party.id;
                    data.buyer.shipto = party.address || 1;
                }else{
                    data.buyer.customer = 1;
                }
            }
        }
        const Product = this.db.getModel('product');
        for(let line of data.lines){
            if (!line.product && line.product_code){
                let product = await Product.first([['code', '=', line.product_code]], {include_base_unit: true});
                if (product){
                    line.product = product.id;
                    line.unit = product.base_unit.id;
                }
            }
            let product = await Product.findById(line.product);
            if (!product.inv_receivable){
                throw new Error(`Sản phẩm ${product.code}.${product.name} không được phép nhập kho`);
            }
            if (!line.unit){
                let product = await Product.first([['id', '=', line.product]], {include_base_unit: true});
                line.unit = product.base_unit.id;
            }
        }
        return this.write(data);
    }

    //limitation with api call
    //1. source and dest of each operation //check o ham write binh thuong
    //2. note type
    //3. owner
    //4. status
    /**
     * Owner do it himself
     * @param {*} data 
     */
     async o_transfer(data){
        data.operation = this.operations.INTERNAL.id;
        data.type = 50;//xuat dieu chuyen noi bo
        //TODO: destination and source
        delete data.carrier;
        data.meta = {
            btcom_v3_code: data.reference,
        };
        
        //handle customer, address in case of api call
        if (data.buyer && !data.buyer.id){
            if (!data.buyer.shipto){
                data.buyer.shipto = 1;
            }
            if (!data.buyer.customer){
                const Customer = this.db.getModel('wh.customer');
                let party = await Customer.first([['code', '=', data.buyer.code]]);
                if (!party){
                    party = await Customer.first([['contact_number', '=', data.buyer.phone]]);
                }
                if (party){
                    data.buyer.customer = party.id;
                    data.buyer.shipto = party.address || 1;
                }else{
                    data.buyer.customer = 1;
                }
            }
        }
        const Product = this.db.getModel('product');
        for(let line of data.lines){
            if (!line.product && line.product_code){
                let product = await Product.first([['code', '=', line.product_code]], {include_base_unit: true});
                if (product){
                    line.product = product.id;
                    line.unit = product.base_unit.id;
                }
            }
            if (!line.unit){
                let product = await Product.first([['id', '=', line.product]], {include_base_unit: true});
                line.unit = product.base_unit.id;
            }
        }
        return this.write(data, {
            _shippable: true //dat trạng thái của các dòng là "chờ xuất kho" ngay khi mới tạo
        });
    }

    /**
     * Chủ hàng tự hủy phiếu xuất
     * @param {*} data 
     */
    async o_cancel(data){
        let inv = await this.findOne([['reference', '=', data.code]]);
        if (inv && inv.meta.btcom_v3_code == data.code){
            //check ownership
            const StorerUser = this.db.getModel('wh.storer.user', this.context);
            if (!(await StorerUser.has_access(inv.owner))){
                throw new Error('E001: Bạn không có quyền thực hiện với chủ hàng này');
            }
            //check status
            if (inv.status != this.statuses.DRAFT.id &&
                inv.status != this.statuses.SHIPPABLE.id){
                throw new Error('Không thể hủy phiếu xuất kho');
            }
            let _client = await this.pool.connect();
            try {
                await _client.query("BEGIN");
                let lines = await Line.search([['inventory', '=', inv.id]]);
                for(let line of lines){
                    if (line.status != this.line_status.NEW.id &&
                        line.status != this.line_status.SHIPPABLE.id){
                        throw new Error('Không thể hủy dòng ở trạng thái hiện tại');
                    }
                    await Line._write({id: line.id, status: this.line_status.CANCELED.id}, {_client});
                }

                const Line = this.db.getModel('wh.inventory.line');
                const History = this.db.getModel('wh.invt.history');
                let history = {
                    who: this.user.username, 
                    category: 'inventory.ship.cancel', 
                    action: 'Hủy yêu cầu xuất kho', 
                    inventory: inv.id,
                    info: {notes: data.notes}
                };
                await this._write({id: inv.id, status: this.statuses.CANCELLED.id}, {_client});
                await History.write(history, {_client});
                await _client.query("COMMIT");
            } catch (error) {
                await _client.query("ROLLBACK");
                throw error;
            } finally {
                _client.release();
            }
            return {
                ok: true,
            }
        }
        return {
            ok: false,
            message: 'Order not found'
        }
    }

    async write_itf(data, options){
        return this.write(data, Object.assign({}, options, {_allow_operation: this.operations.INTERNAL.id}));
    }

    async write(data, options){
        const Product = this.db.getModel('product');

        let lines = data.lines;
        options = options || {};
        
        if (lines.find(l => l.quantity <= 0 || isNaN(l.quantity))){
            let line = lines.find(l => l.quantity <= 0 || isNaN(l.quantity));
            this.log.error(line, 'Invalid quantity number');
            throw new Error(`'Số lượng không hợp lệ: ${line.quantity} (Product ID: ${line.product})`);
        }

        for (let line of lines) {
            const product = await Product.findById(line.product);
            let unit = await Product.check_unit(line.product, line.unit);
            if (!unit){
                throw new Error(`Sản phẩm ${product.code}.${product.name} chọn sai đơn vị tính`);
            }
            if(data.operation == this.operations.SHIP.id){
                if(!product.inv_issuable){
                    throw new Error(`Sản phẩm ${product.code}.${product.name} không được phép xuất kho`);
                }
            }
            if(data.operation == this.operations.RECEIVE.id){
                if(!product.inv_receivable) {
                    throw new Error(`Sản phẩm ${product.code}.${product.name} không được phép nhập kho`);   
                }
            }
        }

        //TODO: save history
        let operation_id, source, destination;
        let current_lines = [];
        let owner = data.owner;
        if (data.id){
            //TODO: check trang thai.
            let inv = await this.findById(data.id);
            operation_id = inv.operation;
            source = inv.source;
            destination = inv.destination;

            if (inv.status != this.statuses.SHIPPED.id){
                if (data.meta){
                    delete data.meta.kt_invoice_code;
                    delete data.meta.kt_invoice_date;
                }
            }
            const status = Object.values(this.statuses).find(s => s.id == inv.status);
            if (!status.edit){
                if (inv.status == this.statuses.CANCELLED.id){
                    throw new Error('Không thể cập nhật ở trạng thái này');
                }else{
                    //đã xuất kho có thể cập nhật số hóa đơn
                    let meta = inv.meta;
                    if (inv.status == this.statuses.SHIPPED.id){
                        if (!data.meta){
                            data.meta = inv.meta || {};
                        }
                        meta = this.add_meta(inv, {
                            kt_invoice_code: data.meta.kt_invoice_code,
                            kt_invoice_date: data.meta.kt_invoice_date
                        })
                    }

                    //in this case, only notes and references are allowed to change.
                    return super.write({
                        id: data.id,
                        notes: data.notes,
                        reference: data.reference,
                        meta
                    }, options);
                }
            }
            current_lines = await this.lines().search([['inventory', '=', data.id]], {
                includes: ['product'],
                fields: ['*', 'product.name']
            });
            delete data.code;
            delete data.status;
            delete data.state;
            //da xuat kho mot phan van co the edit han che.
            if (inv.status == this.statuses.PARTLY_SHIPPED.id){
                delete data.source;
                delete data.owner;
                delete data.type;
                data.lines = data.lines.map(l => {
                    return current_lines.find(cl => 
                        cl.id == l.id && 
                        (cl.status == this.line_status.NEW.id || cl.status == this.line_status.SHIPPABLE.id));
                });
                owner = inv.owner;
            }
            //effective_date?
            delete data.operation;
            if (inv.status != this.statuses.DRAFT.id){
                delete data.source;
                delete data.destination;
                delete data.owner;
                delete data.type;
            }else{
                source = data.source;
                destination = data.destination;
            }
        }else{
            let operations = Object.values(this.operations);
            let operation = operations.find(o => o.id == data.operation);
            let sequence = await this.sequence.findById(operation.sequence);
            data.code = await this.sequence.generate(sequence, data);
            data.status = this.statuses.DRAFT.id;
            delete data.effective_date;
            data.state = 0;
            data.createdby = this.user.username;
            operation_id = operation.id;
            source = data.source;
            destination = data.destination;
            if (options._shippable){
                data.status = this.statuses.SHIPPABLE.id;
            }
        }

        if (options._allow_operation && options._allow_operation != operation_id){
            throw new Error('Invalid operation');
        }

        //khi điều chuyển nội bộ, kho đến có thể là kho đi.
        if (operation_id != this.operations.INTERNAL.id){
            if (source == destination){
                throw new Error('Kho đến chính là kho đi');
            }
        }
        //check permission
        if (operation_id == this.operations.RECEIVE.id){
            //bo trong ncc trong truong hop la nhap tra lai.
            if (options._no_supplier){
                //khong can check nha cung cap.
            }else if (data.type != 12 && !data.supplier){
                throw new Error('Chưa chọn nhà cung cấp');
            }
            if (! await this._check_permission(destination, auth.INV_CREATE)){
                throw new Error('Bạn không có quyền thực hiện');
            }
            for(let line of lines){
                delete line.loc_from;
            }
            //source must be a blackhole
        }else if (operation_id == this.operations.SHIP.id){
            if (! await this._check_permission(source, auth.INV_CREATE)){
                throw new Error('E002.1: Bạn không có quyền thực hiện');
            }
            for(let line of lines){
                delete line.location;
            }
            //dest must be a blackhole
        }else if (operation_id == this.operations.INTERNAL.id){
            if (! await this._check_permission(source, [auth.INV_CREATE, auth.INV_CREATE_ITF])){
                throw new Error('E003: Bạn không có quyền thực hiện');
            }
        }else {
            if (! await this._check_permission(source, auth.INV_CREATE) && ! await this._check_permission(destination, auth.INV_CREATE)){
                throw new Error('E002: Bạn không có quyền thực hiện');
            }
        }
        //check user and owner.
        const StorerUser = this.db.getModel('wh.storer.user', this.context);
        if (!(await StorerUser.has_access(owner))){
            throw new Error('E001: Bạn không có quyền thực hiện với chủ hàng này');
        }
        //prepare lines
        let unchanged_ids = lines.filter(l => l.id).map(l => l.id);
        let protected_ids = current_lines.filter(l => l.status != this.line_status.NEW.id && l.status != this.line_status.SHIPPABLE.id).map(l => l.id);
        let should_removed = current_lines.filter(l => {
            return l.status == this.line_status.NEW.id && !unchanged_ids.includes(l.id);
        });           
        let new_lines = lines.filter(l => l.quantity > 0 && !protected_ids.includes(l.id)).map(l => {
            if (!l.id && should_removed.length > 0){
                let line = should_removed.pop();
                l.id = line.id;
            }
            return l;
        });
        const Unit = this.db.getModel("res.unit");
        //tự động chuyển sang chờ xuất kho?
        for(let line of new_lines){
            let unit = await Unit.findById(line.unit);
            line.qty_base = Unit.to_base_quantity(unit, line.quantity);
            line.qty_approved = 0;
            line.qty_instock = 0;
            let product = await Product.findById(line.product);         
            if (product.items_per_box > 0){
                line.qty_box = round(line.qty_base / product.items_per_box, 2);
            }
            if (options._shippable){
                line.status = this.line_status.SHIPPABLE.id
            }else if (line.status == this.line_status.SHIPPABLE.id){
                delete line.product;
            }else{
                line.status = this.line_status.NEW.id;
            }
        }
        let _client = options._client;       
        let should_commit = true;
        if (options._client){
            should_commit = false;
        }else{
            _client = await this.pool.connect();
        }
        let inventories;
        let should_log = false;
        try{
            let lines_changes = '';    
            //start transaction
            if (should_commit){
                await _client.query("BEGIN");
            } 
            inventories = await super.write(data, {_client});
            for(let line of should_removed){
                should_log = true;
                await this.lines().remove([['id', '=', line.id], ['status', '<>', this.line_status.CANCELED.id]], {_client});
            }
            for(let line of new_lines){ 
                line.inventory = inventories.id;
                line.owner = owner;
                should_log = true;
                let rs = await this.lines().write(line, {_client});                    
                if (rs.meta.row_count == 1){
                    if (rs.meta.is_update){                         
                        lines_changes += 'Dòng #' + rs.id + ' (' + line.product_name + ')' + ': ';
                        lines_changes += rs.meta.changed.map(c => this.lines().fields[c].label + ': ' + line[c]).join(', ');
                        lines_changes += '  \n';
                    }            
                    else {
                        if (data.id) {
                            lines_changes += 'Thêm dòng #' + rs.id + ', sản phẩm: ' + line.product_code + ', số lượng: ' + line.quantity;
                            lines_changes += '  \n';
                        }
                    }
                }                 
            }
            if (data.carrier && data.carrier.driver){
                data.carrier.id = inventories.id;
                await this.carriers().write(data.carrier, {_client});
            }
            if (data.buyer && data.buyer.customer){
                data.buyer.id = inventories.id;
                await this.buyers().write(data.buyer, {_client});
            }
            if (data.sale_order){
                const OrderInv = this.db.getModel('sale.order.inventory');
                await OrderInv.write({
                    id: data.sale_order,
                    inventory: inventories.id
                }, {_client});
            }
            if (!data.id && data.meta && data.meta.from_inv){
                let source = await this.findById(data.meta.from_inv.id);
                let meta = Object.assign({related: []}, source.meta);
                meta.related.push({id: inventories.id, code: data.code});
                await this._write({
                    id: source.id,
                    meta,
                })
            }
            //write changes to history
            let changes = '';                      
            if (lines_changes.includes("Số lượng dự kiến") || lines_changes !== '') {
                changes += lines_changes;
            }
            const History = this.db.getModel("wh.invt.history");
            let history = {
                who: this.user.username,
                category: 'inventory.write',
                action: "Xóa dòng",
                inventory: inventories.id,
                info: {lines:[]},
            };
            if (should_removed.length > 0) {
                for(let line of should_removed){
                    let _line = current_lines.find(l => l.id == line.id);
                    history.info.lines.push({id: _line.id, product: _line.product_name, quantity: line.quantity})
                }
                await History.write(history, { _client });
            }
            if (changes) {
                let history = {
                    who: this.user.username,
                    category: 'inventory.write',
                    action: "Cập nhật sản phẩm",
                    inventory: inventories.id,
                    info: {lines:changes},
                };
                await History.write(history, { _client });
            }

            if (should_commit){
                await _client.query("COMMIT");
                _client.emit('committed');
            }
            //TODO: add more information to return
            if (inventories.meta.row_count > 0 || should_log){
                this.db.log(this.user.username, inventories.meta.is_update ? 'cập nhật' : 'tạo mới', 'wh.inventory', data, inventories.id);
            }
            inventories.code = data.code;
            return inventories;
        }catch(e){
            if (should_commit){
                await _client.query("ROLLBACK");
            }
            throw e;
        } finally {
            //if the client is from options, do not release.
            if (should_commit){
                _client.release();
            }
        }
    }

    async search(domains, options={}){
        if (!this._user_can(auth.ALL_STORER)){
            const StorerUser = this.db.getModel('wh.storer.user', this.context);
            let my_storer = await StorerUser.search([['party', '=', this.user.party_id]]);
            domains.push(['owner', 'IN', my_storer.map(s => s.storer)]);
        }
        let rows = await super.search(domains, options);
        let map = {};
        for(let s of Object.values(this.statuses)){
            map[s.id] = s;
        }
        const OrderInv = this.db.getModel("sale.order.return.inventory", this.context);
        const OrderReturn = this.db.getModel("sale.order.return", this.context);
        const Address = this.db.getModel('res.address');
        for(let row of rows){
            if (!row.meta){
                row.meta = {};
            }
            //nhập trả lại
            if (row.type == 12 && (!row.meta || !row.meta.sale_order_return)){
                let map = await OrderInv.first([['inventory', '=', row.id]]);
                if (map){
                    let order = await OrderReturn.findById(map.id);
                    
                    row.meta.sale_order_return = {
                        id: order.id,
                        code: order.code
                    }
                    this._write({
                        id: row.id,
                        meta: row.meta
                    }).catch(e => {});
                }
            }
            row.status_text = map[row.status] ? map[row.status].text : '-';
            if (options.get_ship_address){
                let buyer = await this.buyers().search([['wh_inventory_buyer.id', '=', row.id]]);
                if (buyer.length > 0 && buyer[0].shipto){
                    let shipto = await Address.findById(buyer[0].shipto);
                    row.ship_address = shipto.display_text;
                }else{
                }
            }
        }
        return rows;
    }
    status_text(status){
        let map = {};
        for(let s of Object.values(this.statuses)){
            map[s.id] = s;
        }
        return map[status] ? map[status].text : '-';
    }
    async read(domains, options){
        let records = await super.search(domains, options);
        const Product = this.db.getModel("product");
        const Unit = this.db.getModel('res.unit');
        const statuses = Object.values(this.statuses);
        
        const SupplierUser = this.db.getModel('supplier.user', this.context);

        for(let i=0; i<records.length; i++){
            let record = records[i];
            let items = await this.lines().search([['inventory', '=', records[i].id]], {
                orderBy: 'product ASC',
                includes: ['product', 'unit', 'location', 'loc_from'],
                fields: ['wh_inventory_line.*', 'product.name', 'unit.display_name', 
                'location.name', 'loc_from.name', 'product.code', 'unit.factor', 'unit.rate',
                'product.weight',
                'product.barcode',
                'product.items_per_box',
                'product.salable', 'product.purchasable', 'product.inv_issuable', 'product.inv_receivable'
            ]
            });
            let total_amount = 0;
            let show_price = true;
            if (record.supplier){
                show_price = await SupplierUser.is_assigned(this.user.id, record.supplier);
            }
            for(let item of items){
                if (!show_price){
                    item.price = 0;
                }
                item.qty_approved_unit = Unit.to_unit_quantity({factor: item.unit_factor, rate: item.unit_rate}, item.qty_approved);
                item.base_unit = await Product.get_base_unit(item.product);
                item.total = item.qty_approved * item.price;
                item.shipped_from = [];
                total_amount += item.qty_approved * item.price;
                if (item.loc_from){
                    let shipped_info = await this.lines().search(
                        [['source.line', '=', item.id]], 
                        {
                            joins: [
                                {to: 'wh.inventory.line.out', by: 'id', as: 'source', column: 'line_source'}
                            ],
                            fields: ['*', 'source.quantity']
                        });
                    item.shipped_from = shipped_info.map(line => {
                        return {
                            location: line.location,
                            batch_id: line.batch_id,
                            id: line.id,
                            receive_date: line.receive_date,
                            expired_date: line.expired_date,
                            qty_select: line.source_quantity,
                        }
                    })
                }
            }
            record.total_amount = total_amount;
            record.total_text = moneyToText(total_amount || 0);
            record.lines = items;
            record._status = statuses.find(s => s.id == record.status) || {text: record.status, id: record.status};
            let carrier = await this.carriers().search([['wh_inventory_carrier.id', '=', record.id]], {includes: ['driver'], fields: ['wh_inventory_carrier.*', 'driver.mobile']});
            let buyer = await this.buyers().search([['wh_inventory_buyer.id', '=', record.id]], {
                includes: ['customer'], fields: ['wh_inventory_buyer.*', 'customer.name']
            });
            if (carrier.length > 0){
                record.carrier = carrier[0];
                record.carrier.phone = carrier[0].driver_mobile;
            }else{
                record.carrier = {driver: '', phone: ''}
            }
            if (buyer.length > 0){
                record.buyer = buyer[0];
            }else{
                record.buyer = {party: '', shipto: '', phone: ''}
            }
        }
        return records;
    }
    async remove(domains, options){
        if (domains){
            domains.push(['status', '=', this.statuses.DRAFT.id])
        }else{
            domains = [['status', '=', this.statuses.DRAFT.id]];
        }
        //release first.
        let inventories = await this.search(domains, options);
        const Line = this.lines();
        for(let inv of inventories){
            let lines = await Line.search([['inventory', '=', inv.id], ['status', '=', this.line_status.PROPOSAL.id]]);
            if (lines.length > 0){
                await this.release(lines);
            }
        }
        return super.remove(domains, options);
    }

    async get_effective_date(id){
        let rs = await this.pool.query(`SELECT MAX(ship_date) as ship_date, MAX(receive_date) as receive_date 
        FROM wh_inventory_line WHERE inventory=$1 AND (status=2 OR status=3)`, [id]);
        return rs.rows[0] || {};
    }

    async _read_for_print(domains, options, req){
        let records = await super.search(domains, options);
        const Product = this.db.getModel("product");
        const Unit = this.db.getModel('res.unit');
        const Supplier = this.db.getModel('product.supplier');
        const Address = this.db.getModel('res.address');
        const statuses = Object.values(this.statuses);
        const SupplierUser = this.db.getModel('supplier.user');
        

        for(let i=0; i<records.length; i++){
            let record = records[i];
            record.status = statuses.find(s => s.id == record.status) || {text: record.status, id: record.status};
            record.qrcode = `lilog:?inv=${record.id}`;
            let items = await this.lines().search([['inventory', '=', records[i].id]], {
                orderBy: 'id ASC',
                includes: ['product', 'unit', 'location', 'loc_from'],
                fields: ['wh_inventory_line.*', 'product.name', 
                'unit.display_name', 
                'unit.id',
                'location.name', 'loc_from.name', 'product.code', 'unit.factor', 
                'unit.rate',
                'product.weight',
                'product.items_per_box',
                'product.barcode',
            ]
            });
            if (record.destination_address){
                let address = await Address.findById(record.destination_address, {});
                record.destination_address = address.display_text;
            }
            if (record.source_address){
                let address2 = await Address.findById(record.source_address);
                record.source_address = address2.display_text;
            }
            if (req.query && req.query.lines){
                let lines = req.query.lines.split('-').map(l => parseInt(l));
                items = items.filter(i => lines.includes(i.id));
            }

            let show_price = true;
            if (record.supplier){
                show_price = await SupplierUser.is_assigned(this.user.id, record.supplier);
            }

            let total_amount = 0;
            let total_after_discount = 0;
            let last_ship_date, first_ship_date, last_receive_date, first_receive_date;
            for(let item of items){
                if (!show_price){
                    item.price = 0;
                }
                item.qty_approved_unit = Unit.to_unit_quantity({factor: item.unit_factor, rate: item.unit_rate}, item.qty_approved);
                item.base_unit = await Product.get_base_unit(item.product);
                item.total = item.qty_approved * item.price;
                item.total_after_discount = item.qty_approved * (item.price-item.discount);
                total_amount += item.qty_approved * item.price;
                total_after_discount += item.qty_approved * (item.price - item.discount);
                item.unit = {
                    name: item.unit_display_name
                }
                if (item.ship_date){
                    let ship_date = moment(item.ship_date);
                    if (!last_ship_date || moment(last_ship_date).isBefore(ship_date)){
                        last_ship_date = item.ship_date;
                    }
                    if (!first_ship_date || moment(first_ship_date).isAfter(ship_date)){
                        first_ship_date = item.ship_date;
                    }
                }
                if (item.receive_date){
                    let receive_date = moment(item.receive_date);
                    if (!last_receive_date || moment(last_receive_date).isBefore(receive_date)){
                        last_receive_date = item.receive_date;
                    }
                    if (!first_receive_date || moment(first_receive_date).isAfter(receive_date)){
                        first_receive_date = item.receive_date;
                    }
                }
                
                if (item.loc_from){
                    let shipped_info = await this.lines().search(
                        [['source.line', '=', item.id]], 
                        {
                            joins: [
                                {to: 'wh.inventory.line.out', by: 'id', as: 'source', column: 'line_source'}
                            ],
                            fields: ['*', 'source.quantity']
                        });
                    item.shipped_from = shipped_info.map(line => {
                        return {
                            location: line.location,
                            id: line.id,
                            receive_date: line.receive_date,
                            expired_date: line.expired_date,
                            qty_select: line.source_quantity,
                        }
                    })
                }                
                
            }

            record.last_ship_date = last_ship_date;
            record.first_ship_date = first_ship_date;
            record.last_receive_date = last_receive_date;
            record.first_receive_date = first_receive_date;
            if (options.group_product == true){
                let _group = {};
                for(let item of items){
                    let key = `${item.product}-${item.issue_code}`
                    if (_group[key]){
                        let _item = _group[key];
                        _item.qty_base += item.qty_base;
                        _item.qty_approved += item.qty_approved;
                        _item.qty_remain = _item.qty_base - _item.qty_approved;
                        _item.total += item.total;
                        _item.quantity += item.quantity;
                    }else{
                        _group[key] = item;
                    }
                }
                items = Object.values(_group);
            }else {
                // tach dong theo lô xuất để lấy hạn sử dụng
                let map = {};
                for(let line of items){
                    if (line.shipped_from && line.shipped_from.length > 0){
                        for(let loc of line.shipped_from){
                            let key = `${line.product}-${line.unit_id}-${line.issue_code}-${loc.expired_date}-${line.price}`;
                            if (!map[key]){
                                map[key] = Object.assign({}, line, {     
                                    source_expired_date: loc.expired_date,
                                    source_qty_select: loc.qty_select,
                                    source_receive_date: loc.receive_date,
                                    qty_approved: loc.qty_select,
                                });
                            }else{
                                map[key].source_qty_select += loc.qty_select;
                                map[key].quantity += line.quantity;
                                map[key].qty_approved = map[key].source_qty_select;
                            }
                        }
                    }else{
                        let key = `${line.product}-${line.unit_id}-${line.issue_code}-${line.price}`;
                        if (!map[key]){
                            map[key] = Object.assign({}, line, {     
                                source_expired_date: '',
                                source_qty_select: 0,
                                source_receive_date: ''
                            });
                        }else{
                            map[key].quantity += line.quantity;
                            map[key].qty_approved += line.qty_approved;
                            map[key].source_qty_select = map[key].qty_approved;
                        }
                    }
                }
                items = Object.values(map);
            }
            record.total_amount = total_amount;
            record.total_after_discount = total_after_discount;
            record.total_text = moneyToText(total_amount || 0);
            record.total_after_discount_text = moneyToText(total_after_discount || 0);
            record.lines = items;
            let carrier = await this.carriers().search([['wh_inventory_carrier.id', '=', record.id]], {includes: ['driver'], fields: ['wh_inventory_carrier.*', 'driver.mobile']});
            let buyer = await this.buyers().search([['wh_inventory_buyer.id', '=', record.id]], {
                includes: ['customer'], fields: ['wh_inventory_buyer.*', 'customer.name']
            });
            if (carrier.length > 0){
                record.carrier = carrier[0];
                record.carrier.phone = carrier[0].driver_mobile;
            }else{
                record.carrier = {driver: '', phone: ''}
            }
            if (buyer.length > 0){
                record.buyer = buyer[0];
                if (record.buyer.shipto > 1){
                    let shipto = await Address.findById(record.buyer.shipto);
                    record.address = shipto.display_text;
                }
                if (record.buyer.customer == 1){
                    record.buyer.customer_name = record.buyer.name;
                }
            }else{
                record.buyer = {party: '', shipto: '', phone: '', customer_name: '', address: ''}
            }
            record.supplier = await Supplier.findById(record.supplier).catch(e => {});
            if (!record.supplier){
                record.supplier = {};
            }
            if (options.get_order){
                const WhOrder = this.db.getModel('sale.order.inventory');
                const SaleLia = this.db.getModel('sale.liability');
                let map = await SaleLia.first([['inventory', '=', record.id]]);
                let order_id;
                if (map){
                    order_id = map.sale_order;
                }else{
                    map = await WhOrder.first([['inventory', '=', record.id]]);
                    if (map){
                        order_id = map.id;
                    }
                }
                if (order_id){
                    const Order = this.db.getModel('sale.order', this.context);
                    const Party = this.db.getModel('res.party');
                    let order = await Order._read_for_print([['id', '=', order_id]]);
                    record.order = order[0];
                    record.support = (await Party.findById(record.order.support).catch(e => {})) || {};
                    for(let line of record.lines){
                        let org = record.order.lines.find(p => p.product == line.product);
                        if (org){
                            line.vat = org.vat;
                            line.price = org.price;
                            line.discount = org.discount;
                            line.discount_rate = org.discount_rate;
                        }
                    }
                }
            }
        }
        return records;
    }

    //gộp đơn của nhiều phiếu xuất.
    async print_lines(domains, opts={}){
        const Line = this.db.getModel('wh.inventory.line');
        let inventories = await this.search(domains, {
            joins: [
                {to: 'wh.inventory.buyer', as: 'buyer', by: 'id'},
                {to: 'sale.liability', as: 'lia', by: 'id', column: 'inventory'},
                {to: 'wh.customer', as: 'customer', by: 'buyer.customer'},
                {to: 'res.address', as: 'addr', by: 'buyer.shipto'},
            ],
            fields: [
                '*', 'customer.name', 'buyer.shipto', 'lia.amount',
                'addr.district_id',
                'addr.province',
                'addr.district',
                'addr.line1',
                'addr.ward',
            ]
        });
        const Address = this.db.getModel('res.address');
        for(let inv of inventories){
            if (inv.buyer_shipto){
                inv.shipto_address = Address.format_display_text({
                    district_id: inv.addr_district_id,
                    province: inv.addr_province,
                    district: inv.addr_district,
                    ward: inv.addr_ward,
                    line1: inv.addr_line1,
                })
            }
        }

        let rows = [];
        const all_lines = await Line.search([['inventory', 'IN', inventories.map(i => i.id)]], {
            includes: ['product', 'unit'],
            fields: [
                'wh_inventory_line.*', 
                'product.weight',
                'product.code', 'product.name', 'unit.display_name'],
        });
        const total_weight = all_lines.reduce((w, line) => w + (line.product_weight > 0 ? line.qty_base * line.product_weight : 0), 0)
        function add(obj, line){
            let key = `${line.product}-${line.unit}`;
            if (obj[key]){
                obj[key].quantity += line.quantity;
                obj[key].qty_base += line.qty_base;
            }else{
                obj[key] = line;
            }
            return obj;
        }
        if (opts.expand_combo){
            rows = [];
            let _cache = {};
            for(let line of all_lines){
                const ProductCombo = this.db.getModel('product.combo');
                let items; 
                if (_cache[line.product]){
                    items = _cache[line.product];
                }else{
                    items = await ProductCombo.search([
                        ['product', '=', line.product]
                    ], {
                        includes: ['item', 'unit'],
                        fields: ['*', 'item.code', 'item.name', 'unit.display_name']
                    });
                    _cache[line.product] = items;
                }
                if (items.length > 0){
                    for(let item of items){
                        rows.push(Object.assign({}, line, {
                            id: `${line.id}-${item.item}`,
                            product: item.item,
                            product_code: item.item_code,
                            product_name: item.item_name,
                            unit_display_name: item.unit_display_name,
                            qty_base: line.qty_base * item.quantity,
                            quantity: line.qty_base * item.qty_unit,
                            unit: item.unit,
                        }));
                    }
                }else{
                    rows.push(Object.assign({}, line));
                }
            }
        }else{
            rows = all_lines;
        }
        //đã tách combo thành các thành phần.
        if (opts.combine_line){
            let lines = {};
            for(let line of rows){
                delete line.id;
                add(lines, line);
            }
            rows = Object.values(lines);
        }

        let org_lines = rows;
        if (opts.expand_combo && opts.combine_line){
            let _lines = {};
            for(let line of all_lines){
                delete line.id;
                add(_lines, line);
            }
            org_lines = Object.values(_lines);
        }

        return {
            rows,
            org_lines,
            total_weight,
            inventories
        }
    }

    async prepare_misa(domains){
        const Line = this.db.getModel('wh.inventory.line');
        const Address = this.db.getModel('res.address');
        const POMap = this.db.getModel('pu.order.inventory');
        const SOMap = this.db.getModel('sale.order.inventory');
        const History = this.db.getModel('wh.invt.history');
        const Customer = this.db.getModel('wh.customer');
        const SaleLia = this.db.getModel('sale.liability');
        const POLia = this.db.getModel('pu.liability', this.context);

        let inventories = await this.search(domains, {
            includes: ['supplier', 'support', 'source', 'destination'],
            fields: ['wh_inventory.*', 
                'source.name',
                'destination.name',
                'supplier.name', 'supplier.code', 'supplier.fullname',
                'polia.purchase_order',
                'solia.sale_order'
            ],
            joins: [
                {to: 'pu.liability', as: 'polia', by: 'id', column: 'inventory'},
                {to: 'sale.liability', as: 'solia', by: 'id', column: 'inventory'}
            ],
            distinct_on: 'wh_inventory.id',
        });
        let rows = [];
        const PO = this.db.getModel('pu.order', this.context);
        const PLine = this.db.getModel('pu.order.line');
        const SO = this.db.getModel('sale.order', this.context);
        const SLine = this.db.getModel('sale.order.line');

        const _customers = {};
        const all_lines = await Line.search([['inventory', 'IN', inventories.map(i => i.id)]], {
            includes: ['product', 'unit'],
            fields: ['wh_inventory_line.*', 'product.code', 'product.name', 'unit.display_name', 'unit.rate', 'unit.factor'],
            orderBy: ['receive_date', 'asc', 'ship_date', 'asc']
        });
        for(let inv of inventories){
            let buyer = await this.buyers().first([['wh_inventory_buyer.id', '=', inv.id]]);
            let customer = {};
            if (buyer && buyer.customer > 0){
                if (_customers[buyer.customer]){
                    customer = _customers[buyer.customer];
                }else{
                    customer = await Customer.findById(buyer.customer);
                    let addr = await Address.findById(customer.address).catch(e => {});
                    customer.address = addr ? addr.display_text : '';
                    _customers[buyer.customer] = customer;
                }
            }else{
                customer = {};
            }
            let order = {}, order_lines = [];
            try{
                //let polia = await POLia.first([['inventory', '=', inv.id]]);
                if (inv.polia_purchase_order){
                    order = await PO.findById(inv.polia_purchase_order);
                    order_lines = await PLine.search([['order_id', '=', order.id]]);
                }else{
                    //let solia = await SaleLia.first([['inventory', '=', inv.id]]);
                    if (inv.solia_sale_order){
                        order = await SO.findById(inv.solia_sale_order);
                        order_lines = await SLine.search([['order_id', '=', order.id]]);
                    }else{
                        let pomap = await POMap.first([['inventory', '=', inv.id]]);
                        if (pomap){
                            order = await PO.findById(pomap.id);
                            order_lines = await PLine.search([['order_id', '=', order.id]]);
                        }else{
                            let somap = await SOMap.first([['inventory', '=', inv.id]]);
                            if (somap){
                                order = await SO.findById(somap.id);
                                order_lines = await SLine.search([['order_id', '=', order.id]]);
                            }
                        }
                    }
                }
            }catch(e){
                
            }
            
            // let lines = await Line.search([['inventory', '=', inv.id]], {
            //     includes: ['product', 'unit'],
            //     fields: ['wh_inventory_line.*', 'product.code', 'product.name', 'unit.display_name', 'unit.rate', 'unit.factor'],
            //     orderBy: ['receive_date', 'asc', 'ship_date', 'asc']
            // });
            let lines = all_lines.filter(l => l.inventory == inv.id);
            let date_indexes = {};
            function get_date_index(key, date){
                if (!date_indexes[key]){
                    date_indexes[key] = {
                        count: 0
                    };
                }
                let data = date_indexes[key];
                let date_key = date.toString();
                if (!data[date_key]){
                    data.count = data.count + 1;
                    data[date_key] = data.count;
                }
                return data[date_key];
            }

            lines.map(l => {
                let line = order_lines.find(li => li.product == l.product);
                if (l.ship_date){
                    l.issue_code = `${inv.code}-${get_date_index('ship', l.ship_date)}`;
                }else{
                    l.issue_code = '';
                }
                if (l.receive_date){
                    l.receive_code = `${inv.code}-${get_date_index('receive', l.receive_date)}`
                }else{
                    l.receive_code = '';
                }
                
                //line.price and l.price should equal.
                if (line){
                    l.vat = line.vat;
                    l.discount = line.discount;
                    l.discount_rate = line.discount_rate;
                }else{
                    l.discount_rate = 0;
                    l.vat = 0;
                    l.discount = 0;
                }
                l.discounted_price = l.price - l.discount;
                l.inv = inv;
                l.customer = customer;
                l.order = order;
                return l;
            });
            rows = rows.concat(lines);
        }
        return {
            rows
        }
    }

    async get_fields(opts){
        let fields = super.get_fields(opts);
        if (opts && opts.to_print === true) {
            let items = [
                {name: 'total_amount', fullname: 'total_amount', label: 'Tổng'},
                {name: 'total_text', fullname: 'total_text', label: 'Tổng bằng chữ'},
                {name: 'total_after_discount', fullname: 'total_after_discount', label: 'Tổng sau CK'},
                {name: 'total_after_discount_text', fullname: 'total_after_discount_text', label: 'Tổng sau CK'},
            ]
            fields = fields.concat(items);
        }
        return fields;
    }

    get_materials(id){
        let helper = require('./wh.inventory.helper');
        return helper.get_materials(this, id);
    }

    async find_tp_orders(id){
        let sql = `SELECT DISTINCT ON (T4.id) T4.* FROM wh_inventory_line T1 
        JOIN tp_order_wh T2 ON T1.id = T2.inventory_line
        JOIN tp_order_line T3 ON T2.torder_line = T3.id
        JOIN tp_order T4 ON T3.tporder = T4.id
        WHERE T1.inventory = $1`;

        let rs = await this.pool.query({
            text: sql,
            values: [id]
        });
        return rs.rows;
    }

    async push_btcom_v3(id){
        const SyncQueue = this.db.queue('btcomv3');
        this.db.addJob(SyncQueue, {id, meta: {user: 'lilog'}}, {
            attempts: 5,
            jobId: `sync-btcom-inventory-${id}`,
            removeOnFail: true,
            removeOnComplete: true,
        });
        return true;
    }
}

module.exports = WhInventory;
