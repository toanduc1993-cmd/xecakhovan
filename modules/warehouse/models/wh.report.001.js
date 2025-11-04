const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');
const moment = require('moment');

class WhReport extends Model {
    constructor(db){
        super("wh_report_001", {
            owner: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: 'wh.storer'}, label: 'Chủ hàng'},
            warehouse: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: 'wh.warehouse'}, label: 'Kho'},
            product: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: 'product'}, label: 'Sản phẩm'},
            instock: {datatype: DATATYPES.DECIMAL, label: 'Tồn kho'},
            sale: {datatype: DATATYPES.DECIMAL, label: 'Số bán hàng'},
            ism: {datatype: DATATYPES.DECIMAL, label: "Invert month of sale", computed: true, sql: "SUM(sale)/SUM(instock)"},
        }, db);
        this.name = 'wh.report.001';
    }
    async init(){
        const view_sql = `
        CREATE VIEW vw_inventory_sale AS
        SELECT
            t1.owner,
            t3.warehouse,
            t1.product,
            -ROUND(t1.qty_base::numeric, 2) as quantity,
            t1.receive_date as effective_date
        FROM wh_inventory_line t1
        JOIN wh_inventory t2 ON t1.inventory = t2.id
        LEFT JOIN wh_location t3 ON t1.location = t3.id
        WHERE t1.location is not null and t1.status = 3 and t2.type = 12
        UNION
        SELECT
            t1.owner,
            t3.warehouse,
            t1.product,
            ROUND(t1.qty_base::numeric, 2) as quantity,
            t1.ship_date as effective_date
        FROM wh_inventory_line t1
        JOIN wh_inventory t2 ON t1.inventory = t2.id
        LEFT JOIN wh_location t3 ON t1.loc_from = t3.id
        WHERE t1.loc_from is not null and t1.status in (2,3,9) and t2.type = 20;`;
        await this.pool.query(view_sql);

        const sql_view_instock = `
        CREATE VIEW vw_inventory_current_stock
        AS
        SELECT 
            l.owner, w.warehouse, l.product, sum(l.qty_instock) as quantity 
        FROM wh_inventory_line l 
        JOIN wh_location w on l.location = w.id 
        WHERE l.qty_instock > 0 group by l.owner, w.warehouse, l.product;`;
        await this.pool.query(sql_view_instock);

        const sql_view_report = `
        CREATE VIEW wh_report_001
        AS
        WITH t2 AS
        (SELECT owner, warehouse, product, ROUND(SUM(quantity) / 3,2) as quantity
        FROM vw_inventory_sale
        WHERE effective_date >= (NOW() - INTERVAL '3 MONTH')
        GROUP BY owner, warehouse, product)
        SELECT 
            COALESCE(t1.owner, t2.owner) as owner,
            COALESCE(t1.warehouse, t2.warehouse) as warehouse,
            COALESCE(t1.product, t2.product) as product,
            COALESCE(t1.quantity, 0) as instock,
            COALESCE(t2.quantity, 0) as sale
        FROM vw_inventory_current_stock t1
        FULL JOIN t2 ON t1.owner = t2.owner AND t1.warehouse = t2.warehouse AND t1.product = t2.product`;
        await this.pool.query(sql_view_report);
    }
    async _drop(){
        const sql = `
        DROP VIEW IF EXISTS wh_report_001;
        DROP VIEW IF EXISTS vw_inventory_sale;
        DROP VIEW IF EXISTS vw_inventory_current_stock;
        `
        await this.pool.query(sql);
    };
    async sync(){
    }
    async write(args, options){}

    permissions(){
        return {
           
        }
    }
}

module.exports = WhReport;