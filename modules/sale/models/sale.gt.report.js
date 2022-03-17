const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');
const moment = require('moment');

class SaleGTReport extends Model {
    constructor(db){
        super("vw_sale_gt_report", {
            customer: {datatype: DATATYPES.INTEGER, label: 'Khách hàng', relationship: {model: 'wh.customer'}},
            customer_group: {datatype: DATATYPES.INTEGER, label: 'Nhóm khách hàng', relationship: {model: 'sale.customer.group'}},
            sale: {datatype: DATATYPES.INTEGER, label: 'Nhân viên', relationship: {model: 'res.party'}},
            product_category: {datatype: DATATYPES.INTEGER, label: 'Nhóm hàng', relationship: {model: 'product.category'}},
        }, db);
        this.name = "sale.gt.report";
    }
    async init(){
        let text = `DROP VIEW IF EXISTS ${this.tableName};
        CREATE VIEW ${this.tableName} AS
        SELECT 
            c.id as customer,
            c.code as customer_code,
            c.name as customer_name,
            adr.district as customer_district,
            adr.province as customer_province,
            cg.customer_group,
            sp.id as sale,
            sp.name as sale_name,
            o.created_at as order_date,
            o.code as order_code,
            p.category_id as product_category,
            cat.name as product_category_name,
            p.code as product_code,
            p.name as product_name,
            u.display_name as product_base_unit,
            p.items_per_box as product_items_per_box,
            line.promotion_status as product_issue_type,
            line.qty_base as quantity,
            line.price as price,
            line.price - line.discount as discounted_price
        FROM sale_order_line line
        JOIN sale_order o ON line.order_id = o.id
        JOIN product p ON line.product = p.id
        LEFT JOIN product_category cat ON p.category_id = cat.id
        LEFT JOIN wh_customer c ON o.customer = c.id
        LEFT JOIN res_party sp ON o.support = sp.id
        LEFT JOIN res_address adr ON c.address = adr.id
        LEFT JOIN res_unit u ON p.default_uom = u.id
        LEFT JOIN sale_customer_group_member cg ON c.id = cg.customer
        UNION
        SELECT 
            c.id as customer,
            c.code as customer_code,
            c.name as customer_name,
            adr.district as customer_district,
            adr.province as customer_province,
            cg.customer_group,
            sp.id as sale,
            sp.name as sale_name,
            o.created_at as order_date,
            o.code as order_code,
            0 as product_category,
            'Thu/chi khác' as product_category_name,
            line.category as product_code,
            line.reason as product_name,
            'Item' as product_base_unit,
            1 as product_items_per_box,
            0 as product_issue_type,
            1 as quantity,
            line.amount as price,
            line.amount as discounted_price
        FROM sale_receivable line
        JOIN sale_order o ON line.order_id = o.id
        LEFT JOIN wh_customer c ON o.customer = c.id
        LEFT JOIN res_party sp ON o.support = sp.id
        LEFT JOIN res_address adr ON c.address = adr.id
        LEFT JOIN sale_customer_group_member cg ON c.id = cg.customer
        UNION
        SELECT 
            c.id as customer,
            c.code as customer_code,
            c.name as customer_name,
            adr.district as customer_district,
            adr.province as customer_province,
            cg.customer_group,
            sp.id as sale,
            sp.name as sale_name,
            o.created_at as order_date,
            o.code as order_code,
            -1 as product_category,
            'Chiết khấu' as product_category_name,
            'CK' as product_code,
            'Chiết khấu đơn' as product_name,
            'Item' as product_base_unit,
            1 as product_items_per_box,
            0 as product_issue_type,
            1 as quantity,
            o.discount as price,
            o.discount as discounted_price
        FROM sale_order o
        LEFT JOIN wh_customer c ON o.customer = c.id
        LEFT JOIN res_party sp ON o.support = sp.id
        LEFT JOIN res_address adr ON c.address = adr.id
        LEFT JOIN sale_customer_group_member cg ON c.id = cg.customer
        WHERE o.discount > 0
        `
        return this.pool.query(text);
    }
    async sync(){
        return this.init();
    }
    async write(args, options){}

    permissions(){
        return {
            sale: auth.GT_REPORT.id,
            read: auth.GT_REPORT.id,
        }
    }

    async _query(text, params){
        let rs = await this.pool.query({
            text, values: params
        });
        return rs.rows;
    }

    /**
     * Bao cao ban hang chi tiet
     */
    async sale(domains, opts){
        return this.search(domains, opts);
    }
}

module.exports = SaleGTReport;