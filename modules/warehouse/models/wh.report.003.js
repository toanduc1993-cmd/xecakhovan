const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');
const moment = require('moment');

/**
 * Báo cáo bán hàng theo nhà cung cấp.
 * Dữ liệu chưa bao gồm hàng trả lại.
 */
class WhReport extends Model {
    constructor(db){
        super("wh_report_003", {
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
            packing_list: {datatype: DATATYPES.BIGINT, label: "ID Nhập hàng"},
            supplier: {datatype: DATATYPES.INTEGER, label: "Nhà cung cấp", relationship: {model: 'product.supplier'}},
            value: {datatype: DATATYPES.FLOAT, label: "Giá trị", sql:"quantity * price"},
        }, db);
        this.name = 'wh.report.003';
    }
    async _drop(){}
    async init(){
        const view_sql = `DROP VIEW IF EXISTS wh_report_003;
        CREATE VIEW wh_report_003 AS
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
            t4.supplier
        FROM wh_inventory_line t1
        JOIN wh_inventory_line_out t2 ON t1.id = t2.line 
        JOIN wh_inventory_line t3 ON t2.line_source = t3.id
        JOIN wh_inventory t4 on t3.inventory = t4.id
        WHERE t4.supplier IS NOT NULL`;
        await this.pool.query(view_sql);
    }
    async sync(){
    }
    async write(args, options){}

    permissions(){
        return {
           
        }
    }
}

module.exports = WhReport;