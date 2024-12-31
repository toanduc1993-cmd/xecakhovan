const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');
const moment = require('moment');
const required = true;

/**
 * Bao cao doanh thu tong hop.
 */
class BTReport002 extends Model {
    constructor(db){
        super("vw_bt_report_002", {
            id: {pk: true, datatype: "serial", label: 'ID'},
            status: {datatype: DATATYPES.INTEGER, required: true, label: 'Trạng thái', default: 1},
            inventory: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: 'wh.inventory', ondelete: "CASCADE"}, label: 'Chứng từ'},
            product: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: 'product'}, label: 'Sản phẩm'},
            sale_order: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: 'sale.order'}, label: 'Đơn hàng'},
            purchase_id: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: 'pu.order'}, label: 'Đơn mua'},
            quantity: {datatype: DATATYPES.FLOAT, required: true, label: 'Số lượng'},
            qty_base: {datatype: DATATYPES.FLOAT, required: true, label: 'Số lượng CB'},
            unit: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: 'res.unit'}, label: 'Đơn vị'},
            ship_date: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày chuyển hàng'},
            receive_date: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày nhận'},
            expired_date: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Hạn sử dụng'},
            mfg_date: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày sản xuất'},
            location: {datatype: DATATYPES.INTEGER, relationship: {model: 'wh.location'}, label: 'Vị trí'}, //vi tri den
            loc_from: {datatype: DATATYPES.INTEGER, relationship: {model: 'wh.location'}, label: 'Vị trí (đi)'}, //vi tri di
            owner: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: 'wh.storer'}, label: 'Chủ hàng'},
            discount: {datatype: DATATYPES.FLOAT, label: 'Chiết khẩu'},
            discount_rate: {datatype: DATATYPES.PERCENT, label: 'Chiết khấu (%)'},
            vat: {datatype: DATATYPES.PERCENT, label: 'VAT', default: 0},
            order_line_id: {datatype: DATATYPES.INTEGER, label: 'Order Line'},
            issue_code: {datatype: DATATYPES.SMALLINT, label: 'Mã vụ việc', default: 0},
            supplier: {datatype: DATATYPES.INTEGER, label: "Nhà cung cấp", relationship: {model: 'product.supplier'}},
            sale_price: {datatype: DATATYPES.FLOAT, required: true, label: 'Giá bán'},
            sale_price_vat: {datatype: DATATYPES.FLOAT, label: 'Giá bán VAT', sql: "vw_bt_report_002.sale_price * (1 + vw_bt_report_002.vat / 100)"},
            sale_value: {datatype: DATATYPES.FLOAT, label: "Thành tiền bán", sql: "quantity * vw_bt_report_002.sale_price"},
            sale_value_vat: {datatype: DATATYPES.FLOAT, label: "Thành tiền bán +VAT"},
            purchase_price: {datatype: DATATYPES.FLOAT, label: "Giá mua ĐVCB"},
            purchase_price_vat: {datatype: DATATYPES.FLOAT, label: "Giá mua VAT", sql: "purchase_price * (1 + vw_bt_report_002.vat / 100)"},
            purchase_value: {datatype: DATATYPES.FLOAT, label: "Giá trị mua", sql: "quantity * purchase_price"},
            purchase_value_vat: {datatype: DATATYPES.FLOAT, label: "Giá trị mua +VAT"},
            profit: {datatype: DATATYPES.FLOAT, label: "Lợi nhuận gộp", sql: "sale_value_vat - purchase_value_vat"},
            profit_percent: {datatype: DATATYPES.FLOAT, label: "Lãi/Lỗ"},
        }, db);
        this.name = "bt.report.002";
    }
    async _drop() {
    }
    async init(){
        let text = `DROP VIEW IF EXISTS ${this.tableName};
        CREATE VIEW ${this.tableName} AS
        SELECT
            t1.id,
            t1.status,
            t1.inventory,
            t1.product,
            t1.unit,
            t1.ship_date,
            t1.receive_date,
            t1.expired_date,
            t1.mfg_date,
            t1.location,
            t1.loc_from,
            t1.owner,
            t1.price,
            t1.discount,
            t1.discount_rate,
            t1.order_line_id,
            t1.issue_code,
            t1.quantity * t2.quantity / t1.qty_base as quantity,
            t2.quantity as qty_base,
            t4.supplier,
            t6.id as sale_order,
            t7.price * t7.quantity / t7.qty_base as sale_price,
            t7.vat as vat,
            t8.price * t8.quantity / t8.qty_base as purchase_price,
            t8.order_id as purchase_id,
            (t7.quantity * t2.quantity / t7.qty_base) * t7.price * (1 + t7.vat / 100) as sale_value_vat,
            (t8.quantity * t2.quantity / t8.qty_base) * t8.price * (1 + t8.vat / 100) as purchase_value_vat,
            ((t7.price * t7.quantity / t7.qty_base) - (t8.price * t8.quantity / t8.qty_base)) / NULLIF(t7.price, 0) as profit_percent
        FROM wh_inventory_line t1
        JOIN wh_inventory_line_out t2 ON t1.id = t2.line 
        JOIN wh_inventory_line t3 ON t2.line_source = t3.id
        JOIN wh_inventory t4 on t3.inventory = t4.id
        JOIN sale_liability t5 ON t1.inventory = t5.inventory
        JOIN sale_order t6 ON t5.sale_order = t6.id
        JOIN sale_order_line t7 ON t1.order_line_id = t7.id
        JOIN pu_order_line t8 ON t3.order_line_id = t8.id
        `
        //20 là xuất bán
        return this.pool.query(text);
    }
    async sync(){
        return this.init();
    }
    async write(args, options){}

    permissions(){
        return {
            read: auth.VIEW.id,
        }
    }
}

module.exports = BTReport002;