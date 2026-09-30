const {Model, DATATYPES} = require('template-core').models;
const {moneyToText} = require('template-core').utils;
const moment = require('moment');
const auth = require('../auth');

const statuses = {
    NEW: {id: 1, text: 'Mới'},
    SHIPPABLE: {id: 11, text: 'Chờ xuất kho'},
    SHIPPED: {id: 2, text: 'Đã xuất kho'},
    RECEIVED: {id: 3, text: 'Đã nhận'},
    PROPOSAL: {id: 9, text: '_PROPOSAL'},
    ON_HOLD: {id: 9, text: 'Tạm giữ'},
    CANCELED: {id: 8, text: 'Hủy'},
}
const status_map = {
    1: statuses.NEW,
    11: statuses.SHIPPABLE,
    2: statuses.SHIPPED,
    3: statuses.RECEIVED,
    9: statuses.ON_HOLD,
    8: statuses.CANCELED,
}
var issue_codes = {};

/**
 *   CREATE INDEX idx_wh_inventory_line_inventory ON public.wh_inventory_line USING btree (inventory)
     CREATE INDEX idx_wh_inventory_line_search_1 ON public.wh_inventory_line USING btree (location, receive_date, product, status)
     CREATE INDEX idx_wh_inventory_line_search_3 ON public.wh_inventory_line USING btree (loc_from, ship_date, product, status)
 *   create index wh_inventory_line_oid on wh_inventory_line(order_line_id);
 */

class WhInventoryLine extends Model {
    constructor(db){
        super("wh_inventory_line", {
            id: {pk: true, datatype: "serial", label: 'ID'},
            status: {datatype: DATATYPES.INTEGER, required: true, label: 'Trạng thái', default: 1},
            inventory: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: 'wh.inventory', ondelete: "CASCADE"}, label: 'Chứng từ'},
            product: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: 'product'}, label: 'Sản phẩm'},
            quantity: {datatype: DATATYPES.FLOAT, required: true, label: 'Số lượng dự kiến'},
            unit: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: 'res.unit'}, label: 'Đơn vị'},
            qty_base: {datatype: DATATYPES.FLOAT, required: true, label: 'Số lượng dự kiến (đơn vị cơ bản)'},
            qty_approved: {datatype: DATATYPES.FLOAT, required: true, label: 'Xác nhận'}, //so luong thuc nhan, tinh theo don vi co ban
            qty_instock: {datatype: DATATYPES.FLOAT, required: true, label: 'Tồn'}, //số lượng hàng còn lại
            qty_box: {datatype: DATATYPES.FLOAT, required: false, label: 'Số kiện'}, //số kiện v3.btcom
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
            discount_rate: {datatype: DATATYPES.PERCENT, label: 'Chiết khấu (%)'},
            vat: {datatype: DATATYPES.PERCENT, label: 'VAT', default: 0},
            order_line_id: {datatype: DATATYPES.INTEGER, label: 'Order Line'},
            issue_code: {datatype: DATATYPES.SMALLINT, label: 'Mã vụ việc', default: 0},
            meta: {datatype: DATATYPES.JSONB, label: "Meta"},
            packing_list: {datatype: DATATYPES.BIGINT, label: "ID Nhập hàng"},
            batch_id: {datatype: DATATYPES.INTEGER, label: "Số lô"},
            //nếu nhập kho nhiều lần thì đây là số lô của dòng ban đầu.
            org_line_id: {datatype: DATATYPES.INTEGER, label: "Dòng gốc mà dòng này được tách ra"},
            last_instock_date: {datatype: DATATYPES.TIMESTAMPTZ, label: "Ngày tồn kho cuối"},
        }, db);
        this.statuses = statuses;
        this.ISSUE_PROMOTION = 1;
        //update issue_codes when there are changes.
        let that = this;
        db.on('res.enum:change', function(data){
            if (data.id && data.id.indexOf('sale.issue-type.') >= 0){
                that.issue_list();
            }
        })
    }
    permissions(){
        return {
            read: auth.VIEW.id,
            status_list: true,
            issue_list: true,
        }
    }
    can_cancel(line){
        return line.status == this.statuses.NEW.id || line.status == this.statuses.SHIPPABLE.id;
    }
    _create_view(){
        let text = `DROP VIEW IF EXISTS vw_inventory_instock;
        CREATE VIEW vw_inventory_instock AS
        SELECT id, qty_approved as quantity, product, location, inventory, 1 as status, receive_date as effective_date, owner
        FROM ${this.tableName} WHERE location IS NOT NULL AND status=3
        UNION
        SELECT id, -qty_approved as quantity, product, loc_from as location, inventory, status, ship_date as effective_date, owner 
        FROM ${this.tableName} WHERE loc_from IS NOT NULL AND status IN (2,3,9)`
        return this.pool.query(text);
    }
    async init(){
        await super.init();
        await this._create_view();
    }
    async sync(){
        await super.sync();
        await this._create_view();
    }
    
    async _write(data, options, extra){
        if (Number.isNaN(data.qty_box)){
            delete data.qty_box;
        }
        return super._write(data, options, extra);
    }

    async split(line, quantity, status, options){

    }

    async issue_list(){
        const Enum = this.db.getModel('res.enum');
        const enums = await Enum.search([
            ['category', '=', 'sale.issue-types'], 
            ['module', 'FLAT_ARRAY_CONTAINS', 'warehouse'],
        ]);
        for(let e of enums){
            issue_codes[e.evalue] = e;
        }
        return enums.map(e => {
            return {
                id: parseInt(e.evalue),
                text: e.name,
            }
        }).sort((a, b) => a.id - b.id);
    }
    status_list(){
        return Object.values(status_map);
    }
    status_text(status){
        if (status_map[status]){
            return status_map[status].text;
        }
        return status;
    }
    issue_text(code){
        const e = issue_codes[code];
        if (e){
            return e.name;
        }
        return 'Bán';
    }
    async search(domains, opts){
        let lines = await super.search(domains, opts);
        const Inv = this.db.getModel('wh.inventory', this.context);
        // Module purchase có thể không được nạp (vd bản clone XECA Kho vận) -> không có PO OEM.
        const PO = this.db.hasModel('pu.order') ? this.db.getModel('pu.order', this.context) : null;
        let hidePrice = false;
        if (PO && opts && !opts._get_oem_price && lines[0]) {
            let inventory = await Inv.first([["id", "=", lines[0].inventory]], { _client: opts._client });
            if (inventory) {
                let purchase = await PO.first([["code", "=", inventory.reference]]);
                if (inventory.operation == 1 && purchase) {
                    if (purchase.type == "OEM") {
                        if (!this._user_can(auth.VIEW_PRICE)) {
                            hidePrice = true;
                        }
                    }
                }
            }
        }    
        if (!issue_codes[0]){
            await this.issue_list();
        }
        lines.map(l => {
            if (!l.issue_code){
                l.issue_code = 0;
            }
            if (hidePrice) {
                l.price = 0;
            }            
            if (l.status){
                l.status_text = this.status_text(l.status);
            }
            l.issue_text = this.issue_text(l.issue_code)
        })
        let cached = {}
        opts = opts || {};
        if (opts.map_inv_type){
            const Inv = this.db.getModel('wh.inventory');
            let types = {};
            for(let opt of Inv.fields.type.options){
                types[opt.id] = opt.text;
            }
            let field_name = opts.map_inv_type + '_text';
            lines.map(l => {
                l[field_name] = types[l[opts.map_inv_type]] || l[opts.map_inv_type];
            })
        }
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
        if (args.action == 'update-ship-date'){
            //TODO: gioi han gi o day khong?
            return this.write({
                id: args.id,
                ship_date: args.ship_date,
                receive_date: args.receive_date,
            }, options);
        } else if (args.action == 'update-price'){
            return this.write({
                id: args.id,
                price: args.price,
            }, options);
        }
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

module.exports = WhInventoryLine;