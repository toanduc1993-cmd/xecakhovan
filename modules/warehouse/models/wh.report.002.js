const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');
const moment = require('moment');

class WhReport extends Model {
    constructor(db){
        super("wh_report_002", {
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
            age: {datatype: DATATYPES.INTEGER, label: "Tuổi kho"},
            purchase_price: {datatype: DATATYPES.FLOAT, label: "Giá mua"},
            purchase_instock_value: {datatype: DATATYPES.FLOAT, label: "Giá trị tồn theo giá mua"},
        }, db);
        this.name = 'wh.report.002';
    }
    async _drop(){};
    async init(){
        // Module purchase có thể không được nạp (vd bản clone XECA Kho vận) -> không có pu_order_line:
        // giữ nguyên cột của view, giá mua để NULL.
        if (!this.db.hasModel('pu.order.line')){
            await this.pool.query(`DROP VIEW IF EXISTS wh_report_002;
            CREATE VIEW wh_report_002 AS
            SELECT t1.*, (now()::date - t1.receive_date::date) as age,
                NULL::numeric as purchase_price, NULL::numeric as purchase_instock_value
            FROM wh_inventory_line t1
            WHERE receive_date IS NOT NULL AND qty_instock > 0 AND status = 3`);
            return;
        }
        const view_sql = `DROP VIEW IF EXISTS wh_report_002;
        CREATE VIEW wh_report_002 AS
        SELECT
            t1.*,
            (now()::date - t1.receive_date::date) as age,
            t2.price as purchase_price,
            (t1.qty_instock * t2.quantity / t2.qty_base) * t2.price as purchase_instock_value
        FROM wh_inventory_line t1
        LEFT JOIN pu_order_line t2 ON t1.order_line_id = t2.id
        WHERE receive_date IS NOT NULL AND qty_instock > 0 AND status = 3`;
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