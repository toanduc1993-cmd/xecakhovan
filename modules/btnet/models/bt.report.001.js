const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');
const moment = require('moment');
const required = true;

/**
 * Bao cao doanh thu tong hop.
 */
class BTReport001 extends Model {
    constructor(db){
        super("vw_bt_report_001", {
            id: {pk: true, datatype: 'serial', label: 'ID'},
            customer: {datatype: DATATYPES.INTEGER, required, label: 'Khách hàng', relationship: {model: 'wh.customer'}},
            status: {datatype: DATATYPES.SMALLINT, required, label: 'Trạng thái', default: 1},
            support: {datatype: DATATYPES.INTEGER, label: 'Phụ trách', relationship: {model: 'res.party'}},
            owner: {datatype: DATATYPES.INTEGER, required, label: 'Chủ hàng', relationship: {model: 'wh.storer'}},
            total_receivable: {datatype: DATATYPES.FLOAT, label: 'Phải thu', default: 0, required},
            revenue: {datatype: DATATYPES.FLOAT, label: "Doanh thu thực tế"},
            amount: {datatype: DATATYPES.FLOAT, label: "Giá trị đơn hàng"},
            diff: {datatype: DATATYPES.FLOAT, label: "Chênh lệch"},
        }, db);
        this.name = "bt.report.001";
    }
    async _drop() {
    }
    async init(){
        let text = `DROP VIEW IF EXISTS ${this.tableName};
        CREATE VIEW ${this.tableName} AS
        SELECT
            t1.id,
            t1.support,
            t1.customer,
            t1.owner,
            t1.created_at,
            t1.total_receivable as amount,
            t1.status,
            SUM(COALESCE(t2.amount, 0) - COALESCE(t3.amount, 0) + COALESCE(t4.amount, 0)) as revenue,
            ROUND(t1.total_receivable - SUM(COALESCE(t2.amount, 0) - COALESCE(t3.amount, 0) + COALESCE(t4.amount, 0))) as diff
        FROM sale_order t1
        LEFT JOIN sale_liability t2 ON t2.sale_order = t1.id
        LEFT JOIN sale_order_return t3 ON t3.order_id = t1.id
        LEFT JOIN sale_order_return_fee t4 ON t4.order_return_id = t3.id
        WHERE t1.status <> 1 AND t1.status <> 90
        GROUP BY t1.id
        `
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

module.exports = BTReport001;