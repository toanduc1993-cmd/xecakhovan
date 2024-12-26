const {Model, DATATYPES} = require('template-core').models;

/**
 * Báo cáo tuổi nợ (bán hàng) tính theo thời gian giao hàng.
 */
class BtReport003 extends Model {
    constructor(db){
        super("vw_bt_report_003", {
            id: {pk: true, datatype: DATATYPES.SERIAL, label: "ID"},
            code: {datatype: DATATYPES.SHORT_STRING, label: "Mã"},
            amount: {datatype: DATATYPES.FLOAT, label: "Giá trị"},
            collected_amount: {datatype: DATATYPES.FLOAT, label: "Đã trả", default: 0},
            debt_amount: {datatype: DATATYPES.FLOAT, label: "Chưa thanh toán", sql: "amount - collected_amount"},
            status: {datatype: DATATYPES.SMALLINT, label: "Trạng thái"},
            notes: {datatype: DATATYPES.TEXT, label: "Ghi chú"},
            effective_date: {datatype: DATATYPES.TIMESTAMPTZ, label: "Ngày chứng từ"},
            sale_order: {datatype: DATATYPES.INTEGER, label: 'Đơn hàng', relationship: {model: 'sale.order', ondelete: "CASCADE", label: 'code'}},
            inventory: {datatype: DATATYPES.INTEGER, label: 'Phiếu xuất/nhập', relationship: {model: 'wh.inventory', ondelete: "CASCADE", label: 'code'}},
            owner: {datatype: DATATYPES.INTEGER, label: 'Chủ hàng', relationship: {model: 'wh.storer'}},
            age: {datatype: DATATYPES.INTEGER, label: "Tuổi nợ"},
        }, db);
        this.name = 'bt.report.003';
    }
    async init(){
        await this.pool.query(`DROP VIEW IF EXISTS vw_inventory_delivery;
        CREATE VIEW vw_inventory_delivery AS
        SELECT 
            t2.inventory, 
            MAX(t4.deliver_time) as deliver_time
        FROM tp_order_wh t1 
        JOIN wh_inventory_line t2 ON t1.inventory_line = t2.id 
        JOIN tp_order_line t3 ON t1.torder_line = t3.id 
        JOIN tp_order t4 ON t3.tporder = t4.id
        WHERE t4.deliver_time IS NOT NULL
        GROUP BY t2.inventory`);

        const view_sql = `DROP VIEW IF EXISTS vw_bt_report_003;
        CREATE VIEW vw_bt_report_003 AS
        SELECT
            t1.*,
            (now()::date - t2.deliver_time::date) as age
        FROM sale_liability t1
        JOIN vw_inventory_delivery t2 ON t1.inventory = t2.inventory
        WHERE effective_date IS NOT NULL AND collected_amount < amount`;
        await this.pool.query(view_sql);
    }
    async _drop(){}
    async sync(){
        return this.init();
    }
    async write(args, options){}

    permissions(){
        return {
           
        }
    }
}

module.exports = BtReport003;