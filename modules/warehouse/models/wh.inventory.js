const {Model, DATATYPES} = require('template-core').models;
const {moneyToText} = require('template-core').utils;
const moment = require('moment');
const auth = require('../auth');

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

class WhInventoryLine extends Model {
    constructor(db, inventory){
        super("wh_inventory_line", {
            id: {pk: true, datatype: "serial", label: 'ID'},
            status: {datatype: DATATYPES.INTEGER, required: true, label: 'Trạng thái', default: 1},
            inventory: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: inventory || 'wh.inventory', ondelete: "CASCADE"}, label: 'Chứng từ'},
            product: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: 'product'}, label: 'Sản phẩm'},
            quantity: {datatype: DATATYPES.FLOAT, required: true, label: 'Số lượng dự kiến'},
            unit: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: 'res.unit'}, label: 'Đơn vị'},
            qty_base: {datatype: DATATYPES.FLOAT, required: true, label: 'Số lượng dự kiến (đơn vị cơ bản)'},
            qty_approved: {datatype: DATATYPES.FLOAT, required: true, label: 'Xác nhận'}, //so luong thuc nhan, tinh theo don vi co ban
            qty_instock: {datatype: DATATYPES.FLOAT, required: true, label: ''}, //số lượng hàng còn lại
            ship_date: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày chuyển hàng'},
            receive_date: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày nhận'},
            best_before_date: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Best before'},
            expired_date: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Hạn sử dụng'},
            mfg_date: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày sản xuất'},
            location: {datatype: DATATYPES.INTEGER, relationship: {model: 'wh.location'}, label: 'Vị trí'}, //vi tri den
            loc_from: {datatype: DATATYPES.INTEGER, relationship: {model: 'wh.location'}, label: 'Vị trí (đi)'}, //vi tri di
            container_box: {datatype: DATATYPES.SHORT_STRING, label: 'Mã Thùng'}, //don vi chua cap 1
            container_pallet: {datatype: DATATYPES.SHORT_STRING, label: 'Mã Pallet'},
            owner: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: 'wh.storer'}, label: 'Chủ hàng'},
            price: {datatype: DATATYPES.FLOAT, required: true, label: 'Giá'}, //gia 1 don vi co ban
            discount: {datatype: DATATYPES.FLOAT, label: 'Chiết khẩu'},
            discount_ratio: {datatype: DATATYPES.INTEGER, label: 'Chiết khấu (%)'},
        }, db);
    }
    permissions(){
        return {
            read: auth.VIEW.id
        }
    }
    async split(line, quantity, status, options){

    }
    async search(domains, opts){
        let lines = await super.search(domains, opts);
        let cached = {}
        if (opts && opts.instock){
            const Inv = this.db.getModel('wh.inventory', this.context);
            for(let line of lines){
                if (!cached[line.inventory]){
                    cached[line.inventory] = (await Inv.findById(line.inventory, {_client: opts._client})).source;
                }
                line.instock = await Inv.get_instock_sum(cached[line.inventory], line.product, line.owner);
            }
        }
        return lines;
    }
    async _import(args, options){
        //convert product_code to product id
        const Product = this.db.getModel('product');
        const Unit = this.db.getModel('res.unit');
        const Inventory = this.db.getModel('wh.inventory');
        if (!args.product && args.product_code){
            let parent = await Product.findOne([['code', '=', args.product_code]]);
            args.product = parent.id;
        }
        let unit = await Unit.findById(args.unit);
        args.qty_base = Unit.to_base_quantity(unit, args.quantity);
        args.status = Inventory.line_status.NEW.id;
        args.qty_approved = 0;
        args.qty_instock = 0;
        return this.write(args, options);
    }
}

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
        }, db)

        this.lines = new WhInventoryLine(db, this);

        this.lines_out = new Model("wh_inventory_line_out", {
            line_source: {pk: true, datatype: DATATYPES.INTEGER},
            line: {pk: true, datatype: DATATYPES.INTEGER},
            quantity: {datatype: DATATYPES.FLOAT, required: true, label: 'Số lượng'}
        }, db)

        this.carrier = new Model('wh_inventory_carrier', {
            id: {pk: true, datatype: DATATYPES.INTEGER, relationship: {model: this, ondelete: 'CASCADE'}, label: 'ID'},
            driver: {datatype: DATATYPES.INTEGER, relationship: {model: 'res.party'}, label: 'Lái xe'},
            driver2: {datatype: DATATYPES.INTEGER, relationship: {model: 'res.party'}, label: 'Phụ xe'},
            vehicle_licplate: {datatype: DATATYPES.SHORT_STRING, label: 'Biển số xe'},
        }, db);

        this.buyer = new Model('wh_inventory_buyer', {
            id: {pk: true, datatype: DATATYPES.INTEGER, relationship: {model: this, ondelete: 'CASCADE'}, label: 'ID'},
            customer: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: 'wh.customer'}, label: 'Khách'},
            shipto: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: 'res.address'}, label: 'Ship đến'},
            address: {datatype: DATATYPES.STRING_LONG, label: 'Địa chỉ'}, //fallback for not having an address
            phone: {datatype: DATATYPES.SHORT_STRING, required: true, label: 'Số điện thoại'},
            name: {datatype: DATATYPES.STRING_LONG, label: 'Tên'},
        }, db);
        
        const warehouse = db.getModel('wh.warehouse');
        this.statuses = {
            DRAFT: {id: 1, text: "Mới"},
            PROPOSAL: {id: 10, text: "_Proposal"},
            SHIPPABLE: {id: 11, text: 'Chờ xuất kho'},
            IN_RECEIVING: {id: 20, text: "Nhập một phần"},
            PARTLY_SHIPPED: {id: 21, text: "Xuất một phần"},
            SHIPPED: {id: 22, text: "Đã xuất kho"},
            COMPLETED: {id: 30, text: "Hoàn thành"},
            CANCELLED: {id: 99, text: "Hủy"},
        }
        this.line_status = {
            NEW: {id: 1, text: 'Mới'},
            SHIPPABLE: {id: 11, text: 'Chờ xuất kho'},
            SHIPPED: {id: 2, text: 'Đã xuất kho'},
            RECEIVED: {id: 3, text: 'Đã nhận'},
            PROPOSAL: {id: 9, text: '_PROPOSAL'},
            CANCELED: {id: 8, text: 'Hủy'},
        }
        this.lines.statuses = this.line_status;
        this.operations = {
            RECEIVE: {
                id: 1, text: "Nhập kho", key: 'receive', permission: auth.INV_INBOUND.id,
                sequence: "wh.inventory.in",
                states: [
                    {source: [], action: "complete_in", action_text: "Hoàn thành"},
                    {destination: [["type", "=", warehouse.Types.WAREHOUSE.id]]},
                ],
                types: [
                    {id: 10, text: 'Nhập tồn kho'},
                    {id: 11, text: 'Nhập điều chỉnh'},
                    {id: 12, text: 'Nhập trả lại'},
                    {id: 14, text: 'Nhập từ chủ hàng khác'},
                ]
            },
            SHIP: {
                id: 2, text: "Xuất kho", key: 'ship', permission: auth.INV_OUTBOUND.id,
                sequence: "wh.inventory.out",
                states: [
                    {source: [["type", "=", warehouse.Types.WAREHOUSE.id]], action: "complete_in_return", action_text: "Hoàn thành"},
                    {destination: []},
                ],
                types: [
                    {id: 20, text: 'Xuất bán'},
                    {id: 21, text: 'Xuất điều chỉnh'},
                    {id: 22, text: 'Xuất hủy'},
                    {id: 23, text: 'Xuất trả lại'},
                    {id: 24, text: 'Xuất đổi chủ hàng'},
                ]
            },
            INTERNAL: {
                id: 5, key: 'internal', permission: auth.INV_INTERNAL_SHIP,
                text: "Chuyển kho nội bộ",
                sequence: "wh.inventory.seq",
                states: [
                    {source: [["type", "=", warehouse.Types.WAREHOUSE.id]], action: "to_transfer", action_text: "Xuất kho"},
                    {destination: [["type", "=", warehouse.Types.WAREHOUSE.id]],}
                ],
                types: [
                    {id: 50, text: 'Xuất điều chuyển nội bộ'},
                    {id: 51, text: 'Sắp xếp kho'},
                ]
            },
        }
        this.fields.status.options = Object.values(this.statuses).filter(t => t.id != 10);
        this.fields.type.options = [].concat(this.operations.RECEIVE.types)
                                        .concat(this.operations.SHIP.types)
                                        .concat(this.operations.INTERNAL.types);
        this.sequence = db.getModel("res.sequence");
        db.register_instance("wh.inventory.line", this.lines);
        db.register_instance("wh.inventory.line.out", this.lines_out);
        db.register_instance("wh.inventory.carrier", this.carrier);
        db.register_instance("wh.inventory.buyer", this.buyer);
    }

    permissions(){
        return {
            read: auth.VIEW.id,
            delete: auth.DELETE.id,
            stats: auth.VIEW.id,
            write: auth.INV_CREATE.id,
            receive: auth.INV_RECEIVE.id,
            ship: auth.INV_SHIP.id,
            cancel: auth.INV_RECEIVE.id,
            shippable: auth.INV_SHIPPABLE.id,
            get_instock: auth.INV_INSTOCK.id,
            get_instock_details: auth.INV_INSTOCK.id,
            o_ship: auth.INV_SHIP.id,
            history_return: auth.INV_RECEIVE.id,
            prepare_misa: auth.VIEW.id,
            check_availability: auth.VIEW.id,
            suggest_location: auth.VIEW.id,
        }
    }
    async init(){
        await super.init();
        await this.lines.init();
        await this.lines_out.init();
        await this.carrier.init();
        await this.buyer.init();
        await this._create_view();
    }
    async sync(){
        await super.sync();
        await this._create_view();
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

    _create_view(){
        let text = `DROP VIEW IF EXISTS vw_inventory_instock;
        CREATE VIEW vw_inventory_instock AS
        SELECT id, qty_approved as quantity, product, location, inventory, 1 as status, receive_date as effective_date, owner
        FROM ${this.lines.tableName} WHERE location IS NOT NULL AND status=3
        UNION
        SELECT id, -qty_approved as quantity, product, loc_from as location, inventory, status, ship_date as effective_date, owner 
        FROM ${this.lines.tableName} WHERE loc_from IS NOT NULL AND status IN (2,3,9)`
        return this.pool.query(text);
    }
    async _count_inbound(product, location){
        let sql = `SELECT SUM(qty_approved) as quantity FROM ${this.lines.tableName} WHERE product=$1 AND location=$2 AND status=$3`;
        let result = await this.pool.query({
            text: sql,
            values: [product, location, this.line_status.RECEIVED.id]
        })
        return result.rows[0].quantity;
    }
    async _count_outbound(product, location, include_proposal){
        let sql = `SELECT SUM(qty_approved) as quantity FROM ${this.lines.tableName} WHERE product=$1 AND loc_from=$2 
        AND (status=$3 OR status=$4 ${include_proposal == true ? 'OR status=$5' : ''})`;
        let result = await this.pool.query({
            text: sql,
            values: [product, location, this.line_status.SHIPPED.id, this.line_status.RECEIVED.id, this.line_status.PROPOSAL.id]
        })
        return result.rows[0].quantity;
    }

    async _check_permission(warehouse){
        if (this._user_can(auth.ALL_WAREHOUSE)){
            return true;
        }
        const User = this.db.getModel('wh.warehouse.user');
        let assigned = await User.count([['warehouse', '=', warehouse], ['party', '=', this.user.party_id]]);
        return assigned > 0;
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
        let query = {
            text: `SELECT SUM(i.quantity) as quantity, l.name, i.location FROM vw_inventory_instock i JOIN wh_location l ON i.location = l.id
            WHERE l.warehouse=$1 AND i.product=$2
            GROUP BY i.location, l.name`,
            values: [warehouse, product]
        }
        let rs = await this.pool.query(query);
        return {
            base_unit,
            rows: rs.rows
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
            sql += ` AND l.warehouse=$${params.length}`;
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
        let rs = await this.lines.search(domains, {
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

    async ship(id, lines, opts){
        //TODO: ship hang theo chu hang?
        //receive one or more lines.
        let inv = await this.findById(id);
        if (opts && opts.owner == inv.owner){
            throw new Error('Hãy chọn chủ hàng khác');
        }

        //validate each line
        const Unit = this.db.getModel('res.unit');
        const Location = this.db.getModel("wh.location");
        const effective_date = new Date();
        for(let line of lines){
            if (!line.loc_from){
                throw new Error('Chưa chọn vị trí trong kho');
            }
            let location = await Location.findById(line.loc_from);
            if (location.warehouse != inv.source){
                throw new Error('Vị trí không hợp lệ');
            }
            let _line = await this.lines.findById(line.id);
            if (_line.inventory != id){
                throw new Error('Invalid operation data');
            }

            //24: xuat doi chu hang
            //xuat doi chu hang hoac dieu chuyen noi bo co the xuat truc tiep tu trang thai moi
            //hoac cho xuat kho.
            if (inv.operation == this.operations.INTERNAL.id || inv.type == 24){
                if (_line.status != this.line_status.NEW.id && 
                    _line.status != this.line_status.SHIPPABLE.id){
                    throw new Error('Không thể xuất kho dòng ở trạng thái không phải: ' + this.line_status.NEW.text);
                }
            }else if (_line.status != this.line_status.SHIPPABLE.id){
                throw new Error('Không thể xuất kho dòng ở trạng thái không phải: ' + this.line_status.SHIPPABLE.text);
            }

            if (!line._approved){
                line._approved = line.quantity;
            }
            if (line._approved < 0){
                throw new Error('Không thể chọn số lượng âm');
            }
            if (line.ship_date && !this._user_can(auth.INV_SELECT_DATE)){
                throw new Error('Bạn không được phép chọn ngày xuất');
            }else{
                if (line.ship_date){
                    //xuat phai la cuoi ngay de tranh bi am
                    line.ship_date = moment(line.ship_date).endOf('day').toDate();
                }
            }
            let receiving_unit = await Unit.findById(line.unit);
            let receiving_qty = Unit.to_base_quantity(receiving_unit, line._approved);
            if (receiving_qty > _line.qty_base){
                throw new Error('Số lượng duyệt vượt quá dự kiến');
            }
            if (line._allocated){
                for(let a of line._allocated){
                    let source = await this.lines.findById(a.id);
                    if (source.location != line.loc_from){
                        throw new Error('Bad data');
                    }
                }
            }

            line.qty_approved = receiving_qty;
            //set all line status to proposal, and check inventory
            //line.status = this.line_status.PROPOSAL.id;
            line._current = _line;
        }
        if (! await this._check_permission(inv.source)){
            throw new Error('Bạn không có quyền thực hiện');
        }

        const History = this.db.getModel('wh.invt.history');
        let history = {
            who: this.user.username, category: 'inventory.ship', action: 'Xuất hàng', inventory: id,
            info: {lines: []}
        };
        let changes = [];
        //try to ship each line. _fifo will make sure the instock is sufficient
        let _client = await this.pool.connect();
        for(let line of lines){
            try{
                await _client.query("BEGIN");
                let _line = line;
                //need to read again from database to make sure data integrity
                let _current = await this.lines.findById(line.id);
                //let unit = await Unit.findById(line.unit);
                //line.qty_approved = Unit.to_base_quantity(unit, line._approved);
                if (line.qty_approved == _current.qty_base){
                    await this.lines.write({
                        id: line.id, 
                        status: this.line_status.SHIPPED.id,
                        qty_approved: line.qty_approved,
                        loc_from: line.loc_from,
                        ship_date: line.ship_date || effective_date,
                    }, {_client});
                    _line = _current;
                    _line.loc_from = line.loc_from;
                    _line.qty_approved = line.qty_approved;
                }else if (line.qty_approved < _current.qty_base){
                    let remain = _current.qty_base - line.qty_approved;
                    let planned_unit = await Unit.findById(_current.unit);
                    //update old row quantity
                    await this.lines.write({
                        id: line.id, 
                        //status: line.status, do not change.
                        qty_approved: 0,
                        qty_base: remain, 
                        quantity: Unit.to_unit_quantity(planned_unit, remain)}, {_client});
                    let _new_line = Object.assign({}, _current);
                    delete _new_line.id;
                    _new_line.unit = line.unit;
                    _new_line.qty_base = line.qty_approved;
                    _new_line.qty_approved = line.qty_approved;
                    _new_line.quantity = line._approved;
                    _new_line.status = this.line_status.SHIPPED.id;
                    _new_line.loc_from = line.loc_from;
                    _new_line.ship_date = line.ship_date || effective_date;
                    let rs = await this.lines.write(_new_line, {_client});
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
                history.info.lines.push({id: _line.id, quantity: _line.qty_approved});
                changes.push(_line);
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
        //update status to shipped or partly shipped
        await this._update_status(inv);
        await History.write(history);
        _client.release();
        //trong truong hop xuat doi chu hang
        if (inv.type == 24){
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
                }
                for(let l of changes){
                    let source = await this.lines_out.search([['line', '=', l.id]]);
                    let source_lines = await this.lines.search([['id', 'IN', source.map(s => s.line_source)]]);
                    for(let sl of source_lines){
                        let src = source.find(s => s.line_source == sl.id);
                        if (src.quantity == sl.qty_base){
                        }else{
                            sl.quantity = l.quantity;
                            sl.unit = l.unit;
                        }
                        delete sl.id;
                        delete sl.receive_date;
                        inv_receive.lines.push(sl);
                    }
                }
                //save
                let rs = await this.write(inv_receive);
                let lines = await this.lines.search([['inventory', '=', rs.id]]);
                await this.receive(rs.id, lines);
            } catch (error) {
                console.log(error);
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
            text: `SELECT COUNT(*) as total, status FROM ${this.lines.tableName} WHERE inventory=$1 GROUP BY status`,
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
        let status = this.statuses.DRAFT;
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
    /** Auto assigned product by FIFO */
    async _fifo(inv, line, options){
        let card = await this.db.redis.zcard(this._fifo_key(line, line.loc_from));
        let location = line.loc_from;
        card = parseInt(card);
        if (card < line.qty_approved){
            //initiate self correction process
            let real_instock = await this.get_location_instock(line.loc_from, line.product);
            if (real_instock < line.qty_approved){
                throw new Error('Tồn kho không đủ')
            }else{
                let lines = await this.lines.search([['product', '=', line.product], 
                ['qty_instock', '>', 0], 
                ['status', '=', this.line_status.RECEIVED.id],
                ['location', '=', location]]);
                for(let line of lines){
                    await this._sync_fifo_queue(line);
                }
                //throw new Error('E100: Vui lòng thử lại');
                //co the van khong du ton kho neu khac chu hang, etc.
                card = await this.db.redis.zcard(this._fifo_key(line, line.loc_from));
                card = parseInt(card);
                if (card < line.qty_approved){
                    throw new Error('E100: Tồn kho không đủ');
                }
            }
        }
        let candidates = [];
        try{
            candidates = await this.db.redis.zpopmin(this._fifo_key(line, location), Math.ceil(line.qty_approved));
            let _can = [];
            let count = {};
            for(let i=0; i<candidates.length-1; i += 2){
                let line_id = candidates[i].split(':')[0];
                _can.push({line_id, val: candidates[i], score: candidates[i+1]});
                if (!count[line_id]) {count[line_id] = 0}
                count[line_id]++;
            }
            candidates = _can;
            let source_lines = Object.keys(count).map(id => parseInt(id));
            //make sure we have enough in stock
            let lines = await this.lines.search([['id', 'IN', source_lines]]);
            let total_instock = lines.reduce((t, l) => { return t + l.qty_instock;}, 0);
            let need_sync = [];
            while (total_instock < line.qty_approved){
                //need to get more
                let _additional_line = await this.db.redis.zpopmin(this._fifo_key(line, location), 1);
                let _id = _additional_line[0].split(':')[0];
                if (count[_id]){
                    continue;
                }
                let _line = await this.lines.findById(_id);
                lines.push(_line);
                candidates.push({line_id: _id});
                source_lines.push(parseInt(_id));
                total_instock += _line.qty_instock;
            }
            let total = line.qty_approved;
            for(let sl of lines){
                let take = Math.min(sl.qty_instock, total);
                //check owner
                let source = await this.lines.findById(sl.id, options);
                if (source.owner != line.owner){
                    throw new Error('Không thể xuất hàng của chủ hàng khác');
                }
                let result = await options._client.query({
                    text: `UPDATE ${this.lines.tableName} SET qty_instock=qty_instock - $1 WHERE id=$2 RETURNING qty_instock as instock`,
                    values: [take, sl.id]
                });
                await this.lines_out.write({
                    line: line.id, line_source: sl.id, quantity: take
                },options);
                result = result.rows[0];
                if (!result){
                    throw new Error('E101: Có lỗi xảy ra, vui lòng thử lại sau.');
                }
                if (result.instock < 0){
                    throw new Error('Không thể xuất vượt giới hạn');
                }
                total = total - take;
                if (take < sl.qty_instock){
                    need_sync.push(sl.id);
                }
            }
            for(let id of need_sync){
                this.sync_instock_queue(id, options).catch((er) => {});
            }
            return {
                candidates,
            };
        }catch(e){
            //push candidates back
            //NOTE: co che dong bo chua hieu qua.
            //1. ham sync_instock_queue khong an toan voi nhieu thread
            //2. truong hop line_id da bi xoa, thi chua co cach go toan bo cac muc cua line nay trong
            //queue ra.
            let line_ids = candidates.map(c => c.line_id);
            let ids = Array.from(new Set(line_ids));
            for(let id of ids){
                await this.sync_instock_queue(id, options).catch((er) => {});
            }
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
        let total = allocated.reduce((s, i) => { return s + i.qty_select}, 0);
        if (total != line.qty_approved){
            throw new Error('E101: Bad data');
        }
        for(let sl of allocated){
            let source = await this.lines.findById(sl.id, options);
            if (source.owner != line.owner){
                throw new Error('Không thể xuất hàng của chủ hàng khác');
            }
            let result = await options._client.query({
                text: `UPDATE ${this.lines.tableName} SET qty_instock=qty_instock - $1 WHERE id=$2 RETURNING qty_instock as instock`,
                values: [sl.qty_select, sl.id]
            });
            await this.lines_out.write({
                line: line.id, line_source: sl.id, quantity: sl.qty_select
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
        if (line.status == this.line_status.RECEIVED.id){
            for(let i=0; i<line.qty_approved; i++){
                let score = 0;
                if (line.expired_date){
                    score = moment(line.expired_date).unix();
                }else{
                    score = moment(line.receive_date).add(5, 'years').unix();
                }
                await this.db.redis.zadd(this._fifo_key(line, line.location), score, `${line.id}:${i}`);
            }
        }
    }

    async sync_instock_queue(line_id, options){
        let line = await this.lines.findById(line_id, options);
        return this._sync_fifo_queue(line);
    }

    async _sync_fifo_queue(line){
        if (line.status == this.line_status.RECEIVED.id && line.location){
            for(let i=Math.ceil(line.qty_instock); i<line.qty_approved; i++){
                this.db.redis.zrem(this._fifo_key(line, line.location), `${line.id}:${i}`);
            }
            //hack to avoid too much work load here.
            if (line.qty_instock > 1000){
                return;
            }
            for(let i=0; i<line.qty_instock; i++){
                let score = 0;
                if (line.expired_date){
                    score = moment(line.expired_date).unix();
                }else{
                    score = moment(line.receive_date).add(5, 'years').unix();
                }
                await this.db.redis.zadd(this._fifo_key(line, line.location), score, `${line.id}:${i}`);
            }
        }
    }

    async receive(id, lines){
        //receive one or more lines.
        let inv = await this.findById(id);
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
            if (!line._approved){
                line._approved = line.quantity;
            }
            if (line._approved <= 0){
                throw new Error('Không thể chọn số lượng âm');
            }
            let location = await Location.findById(line.location);
            if (location.warehouse != inv.destination){
                throw new Error('Vị trí không hợp lệ');
            }
            let _line = await this.lines.findById(line.id);
            if (_line.inventory != id){
                throw new Error('Invalid operation data');
            }
            if (line.receive_date && !this._user_can(auth.INV_SELECT_DATE)){
                throw new Error('Bạn không được phép chọn ngày nhập');
            }
            let receiving_unit = await Unit.findById(line.unit);
            let qty_receiving = Unit.to_base_quantity(receiving_unit, line._approved);
            if (qty_receiving > _line.qty_base){
                throw new Error('Không thể nhập quá số lượng dự kiến');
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
            if (qty_receiving == _line.qty_base){
                lines_new.push({
                    id: line.id, 
                    qty_approved: _line.qty_base,
                    qty_instock: _line.qty_base,
                    product: _line.product,
                    location: line.location,
                    expired_date: line.expired_date,
                    best_before_date: line.best_before_date,
                    receive_date: line.receive_date || effective_date,
                    status: this.line_status.RECEIVED.id
                });
            }else if (qty_receiving < _line.qty_base){
                let planned_unit = line.unit == _line.unit ? receiving_unit : await Unit.findById(_line.unit);
                let remain = _line.qty_base - qty_receiving;
                let update = {id: line.id, qty_base: remain, quantity: Unit.to_unit_quantity(planned_unit, remain)};
                if (_line.status == this.line_status.SHIPPED.id){
                    update.qty_approved = remain;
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
                _new.expired_date = line.expired_date;
                _new.best_before_date = line.best_before_date;
                if (!_new.receive_date){
                    _new.receive_date = effective_date;
                }
                lines_new.push(_new);
            }else{
                throw new Error('Số lượng duyệt vượt quá dự kiến');
            }
        }
        if (inv.operation == this.operations.SHIP.id){
            if (! await this._check_permission(inv.source)){
                throw new Error('Bạn không có quyền thực hiện');
            }
        }else{
            if (! await this._check_permission(inv.destination)){
                throw new Error('Bạn không có quyền thực hiện');
            }
        }
        const History = this.db.getModel('wh.invt.history');
        let history = {
            who: this.user.username, category: 'inventory.receive', action: 'Nhận hàng', inventory: id,
            info: {lines: []}
        };
        let _client = await this.pool.connect();
        try{
            //update all or none
            await _client.query("BEGIN");
            for(let line of lines_new){
                let r = await this.lines.write(line, {_client});
                line.id = r.id;
                history.info.lines.push({id: line.id, quantity: line.qty_approved});
            }
            //new_lines status are new, do not need to save in history.
            for(let line of lines_update){
                await this.lines.write(line, {_client});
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
        for(let line of lines){
            let _line = await this.lines.findById(line.id);
            if (_line.inventory != id){
                throw new Error('Invalid operation data');
            }
            if (_line.status != this.line_status.NEW.id){
                throw new Error('Không thể cập nhật dòng trạng thái không phải: ' + this.line_status.NEW.text);
            }
            new_lines.push({
                id: _line.id,
                status: this.line_status.SHIPPABLE.id
            });
        }
        //hay kho di?
        if (inv.operation == this.operations.SHIP.id){
            if (! await this._check_permission(inv.source)){
                throw new Error('Bạn không có quyền thực hiện');
            }
        }else{
            if (! await this._check_permission(inv.destination)){
                throw new Error('Bạn không có quyền thực hiện');
            }
        }
        let _client = await this.pool.connect();
        try{
            //update all or none
            await _client.query("BEGIN");
            for(let line of new_lines){
                await this.lines.write(line, {_client});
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
    async cancel(id, lines){
        //receive one or more lines.
        let inv = await this.findById(id);
        //validate each line
        let new_lines = [];
        for(let line of lines){
            let _line = await this.lines.findById(line.id);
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
        }
        //hay kho di?
        if (inv.operation == this.operations.SHIP.id){
            if (! await this._check_permission(inv.source)){
                throw new Error('Bạn không có quyền thực hiện');
            }
        }else{
            if (! await this._check_permission(inv.destination)){
                throw new Error('Bạn không có quyền thực hiện');
            }
        }
        let _client = await this.pool.connect();
        try{
            //update all or none
            await _client.query("BEGIN");
            for(let line of new_lines){
                await this.lines.write(line, {_client});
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
        //handle customer, address in case of api call
        if (data.buyer && !data.buyer.id){
            if (!data.buyer.shipto){
                data.buyer.shipto = 1;
            }
            if (!data.buyer.customer){
                const Customer = this.db.getModel('wh.customer');
                let party = await Customer.search([['contact_number', '=', data.buyer.phone]]);
                if (party && party[0]){
                    data.buyer.customer = party[0].id;
                    data.buyer.shipto = party[0].address || 1;
                }else{
                    data.buyer.customer = 1;
                }
            }
        }
        return this.write(data);
    }

    async write(data, options){
        let lines = data.lines;
        options = options || {};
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
            if (inv.status != this.statuses.DRAFT.id && 
                inv.status != this.statuses.SHIPPABLE.id && 
                inv.status != this.statuses.IN_RECEIVING.id &&
                inv.status != this.statuses.PARTLY_SHIPPED.id){
                
                if (inv.status == this.statuses.CANCELLED.id){
                    throw new Error('Không thể cập nhật ở trạng thái này');
                }else{
                    //in this case, only notes and references are allowed to change.
                    return super.write({
                        id: data.id,
                        notes: data.notes,
                        reference: data.reference
                    }, options);
                }
            }
            current_lines = await this.lines.search([['inventory', '=', data.id]]);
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
            //can be update if status is draft
            //delete data.source;
            //delete data.destination;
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
        }
        //khi điều chuyển nội bộ, kho đến có thể là kho đi.
        if (operation_id != this.operations.INTERNAL.id){
            if (data.source == data.destination){
                throw new Error('Kho đến chính là kho đi');
            }
        }
        //check permission
        if (operation_id == this.operations.RECEIVE.id){
            //bo trong ncc trong truong hop la nhap tra lai.
            if (data.type != 12 && !data.supplier){
                throw new Error('Chưa chọn nhà cung cấp');
            }
            if (! await this._check_permission(destination)){
                throw new Error('Bạn không có quyền thực hiện');
            }
            for(let line of lines){
                delete line.loc_from;
            }
            //source must be a blackhole
        }else if (operation_id == this.operations.SHIP.id){
            if (! await this._check_permission(source)){
                throw new Error('E002.1: Bạn không có quyền thực hiện');
            }
            for(let line of lines){
                delete line.location;
            }
            //dest must be a blackhole
        }else {
            if (! await this._check_permission(source) && ! await this._check_permission(destination)){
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
        for(let line of new_lines){
            let unit = await Unit.findById(line.unit);
            line.qty_base = Unit.to_base_quantity(unit, line.quantity);
            if (line.status == this.line_status.SHIPPABLE.id){
                delete line.product;
            }else{
                line.status = this.line_status.NEW.id;
            }
            line.qty_approved = 0;
            line.qty_instock = 0;
        }
        let _client = options._client;
        let should_commit = true;
        if (options._client){
            should_commit = false;
        }else{
            _client = await this.pool.connect();
        }
        let inventories;
        try{
            //start transaction
            if (should_commit){
                await _client.query("BEGIN");
            }
            inventories = await super.write(data, {_client});
            for(let line of should_removed){
                await this.lines.remove([['id', '=', line.id]], {_client});
            }
            for(let line of new_lines){
                line.inventory = inventories.id;
                line.owner = data.owner;
                await this.lines.write(line, {_client});
            }
            if (data.carrier && data.carrier.driver){
                data.carrier.id = inventories.id;
                await this.carrier.write(data.carrier, {_client});
            }
            if (data.buyer && data.buyer.customer){
                data.buyer.id = inventories.id;
                await this.buyer.write(data.buyer, {_client});
            }
            if (data.sale_order){
                const OrderInv = this.db.getModel('sale.order.inventory');
                await OrderInv.write({
                    id: data.sale_order,
                    inventory: inventories.id
                }, {_client});
            }
            if (should_commit){
                await _client.query("COMMIT");
                _client.emit('committed');
            }
            //TODO: add more information to return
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

    async search(domains, options){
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
        for(let row of rows){
            row.status_text = map[row.status] ? map[row.status].text : '-';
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
        for(let i=0; i<records.length; i++){
            let record = records[i];
            let items = await this.lines.search([['inventory', '=', records[i].id]], {
                orderBy: 'product ASC',
                includes: ['product', 'unit', 'location', 'loc_from'],
                fields: ['wh_inventory_line.*', 'product.name', 'unit.display_name', 
                'location.name', 'loc_from.name', 'product.code', 'unit.factor', 'unit.rate'
            ]
            });
            let total_amount = 0;
            for(let item of items){
                item.qty_approved_unit = Unit.to_unit_quantity({factor: item.unit_factor, rate: item.unit_rate}, item.qty_approved);
                item.base_unit = await Product.get_base_unit(item.product);
                item.total = item.qty_approved * item.price;
                total_amount += item.qty_approved * item.price;
            }
            record.total_amount = total_amount;
            record.total_text = moneyToText(total_amount || 0);
            record.lines = items;
            record._status = statuses.find(s => s.id == record.status) || {text: record.status, id: record.status};
            let carrier = await this.carrier.search([['wh_inventory_carrier.id', '=', record.id]], {includes: ['driver'], fields: ['wh_inventory_carrier.*', 'driver.mobile']});
            let buyer = await this.buyer.search([['wh_inventory_buyer.id', '=', record.id]], {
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
        for(let i=0; i<records.length; i++){
            let record = records[i];
            record.status = statuses.find(s => s.id == record.status) || {text: record.status, id: record.status};
            let items = await this.lines.search([['inventory', '=', records[i].id]], {
                orderBy: 'id ASC',
                includes: ['product', 'unit', 'location', 'loc_from'],
                fields: ['wh_inventory_line.*', 'product.name', 'unit.display_name', 
                'location.name', 'loc_from.name', 'product.code', 'unit.factor', 'unit.rate'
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
            let total_amount = 0;
            let total_after_discount = 0;
            let last_ship_date, first_ship_date, last_receive_date, first_receive_date;
            for(let item of items){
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
            }
            record.last_ship_date = last_ship_date;
            record.first_ship_date = first_ship_date;
            record.last_receive_date = last_receive_date;
            record.first_receive_date = first_receive_date;
            if (options.group_product == true){
                let _group = {};
                for(let item of items){
                    if (_group[item.product]){
                        let _item = _group[item.product];
                        _item.qty_base += item.qty_base;
                        _item.qty_approved += item.qty_approved;
                        _item.qty_remain = _item.qty_base - _item.qty_approved;
                        _item.total += item.total;
                    }else{
                        _group[item.product] = item;
                    }
                }
                items = Object.values(_group);
            }
            record.total_amount = total_amount;
            record.total_after_discount = total_after_discount;
            record.total_text = moneyToText(total_amount || 0);
            record.total_after_discount_text = moneyToText(total_after_discount || 0);
            record.lines = items;
            let carrier = await this.carrier.search([['wh_inventory_carrier.id', '=', record.id]], {includes: ['driver'], fields: ['wh_inventory_carrier.*', 'driver.mobile']});
            let buyer = await this.buyer.search([['wh_inventory_buyer.id', '=', record.id]], {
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
                let map = await WhOrder.first([['inventory', '=', record.id]]);
                if (map){
                    const Order = this.db.getModel('sale.order', this.context);
                    const Party = this.db.getModel('res.party');
                    let order = await Order._read_for_print([['id', '=', map.id]]);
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

    async prepare_misa(domains){
        const Line = this.db.getModel('wh.inventory.line');
        const Address = this.db.getModel('res.address');
        const POMap = this.db.getModel('pu.order.inventory');
        const SOMap = this.db.getModel('sale.order.inventory');
        const History = this.db.getModel('wh.invt.history');
        const Customer = this.db.getModel('wh.customer');
        let inventories = await this.search(domains, {
            includes: ['supplier', 'support', 'source', 'destination'],
            fields: ['wh_inventory.*', 
                'source.name',
                'destination.name',
                'supplier.name', 'supplier.code', 'supplier.fullname',
            ]
        });
        let rows = [];
        for(let inv of inventories){
            let buyer = await this.buyer.first([['wh_inventory_buyer.id', '=', inv.id]]);
            let customer = {};
            if (buyer){
                customer = await Customer.findById(buyer.customer);
                let addr = await Address.findById(customer.address).catch(e => {});
                customer.address = addr ? addr.display_text : '';
            }else{
                customer = {};
            }
            let order = {}, order_lines = [];
            try{
                let pomap = await POMap.first([['inventory', '=', inv.id]]);
                if (pomap){
                    const PO = this.db.getModel('pu.order', this.context);
                    const Line = this.db.getModel('pu.order.line');
                    order = await PO.findById(pomap.id);
                    order_lines = await Line.search([['order_id', '=', order.id]]);
                }else{
                    let somap = await SOMap.first([['inventory', '=', inv.id]]);
                    if (somap){
                        const SO = this.db.getModel('sale.order', this.context);
                        const Line = this.db.getModel('sale.order.line');
                        order = await SO.findById(somap.id);
                        order_lines = await Line.search([['order_id', '=', order.id]]);
                    }
                }
            }catch(e){
                
            }
            let lines = await Line.search([['inventory', '=', inv.id]], {
                includes: ['product', 'unit'],
                fields: ['wh_inventory_line.*', 'product.code', 'product.name', 'unit.display_name', 'unit.rate', 'unit.factor']
            });
            let history = await History.search([['inventory', '=', inv.id], ['category', '=', 'inventory.ship']], 
            {orderBy: 'id asc'});
            let sub_code = {};
            for(let i=0; i<history.length; i++){
                for(let l of history[i].info.lines){
                    sub_code[l.id] = i+1;
                }
            }
            history = await History.search([['inventory', '=', inv.id], ['category', '=', 'inventory.receive']], 
            {orderBy: 'id asc'});
            let receive_code = {};
            for(let i=0; i<history.length; i++){
                for(let l of history[i].info.lines){
                    receive_code[l.id] = i+1;
                }
            }
            lines.map(l => {
                let line = order_lines.find(li => li.product == l.product);
                if (sub_code[l.id]){
                    l.issue_code = `${inv.code}-${sub_code[l.id]}`;
                }else{
                    l.issue_code = '';
                }
                if (receive_code[l.id]){
                    l.receive_code = `${inv.code}-${receive_code[l.id]}`;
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
}

module.exports = WhInventory;