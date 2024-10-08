const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');

class PuReport02 extends Model {
    constructor(db){
        super("vw_pu_report02", {
            customer: {datatype: DATATYPES.INTEGER, label: 'Khách hàng', relationship: {model: 'wh.customer'}},
            support: {datatype: DATATYPES.INTEGER, label: 'Nhân viên', relationship: {model: 'res.party'}},
            order_date: {datatype: DATATYPES.TIMESTAMPTZ, label: "Ngày tạo"},
            order_code: {datatype: DATATYPES.STRING, label: "Mã đơn hàng"},
            product_category: {datatype: DATATYPES.INTEGER, label: "Nhóm hàng", relationship: {model: 'product.category'}},
            product: {datatype: DATATYPES.INTEGER, label: "Sản phẩm", relationship: {model: 'product'}},
            product_issue_type: {datatype: DATATYPES.INTEGER, label: "Mã vụ việc"},
            price: {datatype: DATATYPES.FLOAT, label: "Giá"},
            price_discounted: {datatype: DATATYPES.FLOAT, label: "Giá sau CK"},
            owner: {datatype: DATATYPES.INTEGER, relationship: {model: 'wh.storer'}, label: "Chủ hàng"},
            vat: {datatype: DATATYPES.FLOAT, label: "VAT"},
            ref_code: {datatype: DATATYPES.STRING, label: "Mã PX/Đơn trả"},
            discount: {datatype: DATATYPES.FLOAT, label: "Giá trị CK"},
            discount_rate: {datatype: DATATYPES.PERCENT, label: "Tỉ lệ CK"},
        }, db);
        this.name = "pu.report02";
    }
    async _drop() {
        return this.pool.query(`DROP VIEW IF EXISTS ${this.tableName};`);
    }
    async init(){
        /**
         * JOIN inventory vì chỉ lấy trả hàng đã nhập kho.
         */
        let text = `DROP VIEW IF EXISTS ${this.tableName};
        CREATE VIEW ${this.tableName} AS
        SELECT 
            o.supplier,
            lia.effective_date as order_date,
            o.code as order_code,
            COALESCE(p.category_id, 0) as product_category,
            COALESCE(cat.name, 'Khác') as product_category_name,
            ol.product as product,
            line.code as product_code,
            line.name as product_name,
            line.unit as product_unit,
            COALESCE(p.items_per_box, 1) as product_items_per_box,
            line.quantity as quantity,
            line.price as price,
            line.price - COALESCE(line.discount, 0) as price_discounted,
            o.status as status,
            o.owner as owner,
            line.vat as vat,
            wh_inventory.code as ref_code,
            line.discount as discount,
            line.discount_rate as discount_rate
        FROM pu_liability_line line
        JOIN pu_liability lia ON line.liability = lia.id
        JOIN pu_order o ON lia.purchase_order = o.id
        LEFT JOIN wh_inventory ON lia.inventory = wh_inventory.id
        LEFT JOIN pu_order_line ol ON ol.id = line.order_line_id
        LEFT JOIN product p ON ol.product = p.id
        LEFT JOIN product_category cat ON p.category_id = cat.id
        WHERE lia.effective_date IS NOT NULL
        UNION ALL
        SELECT 
            o.supplier,
            t2.effective_date as order_date,
            o.code as order_code,
            p.category_id as product_category,
            cat.name as product_category_name,
            line.product as product,
            p.code as product_code,
            p.name as product_name,
            u.display_name as product_unit,
            p.items_per_box as product_items_per_box,
            -line.quantity_return as quantity,
            line.price as price,
            line.price - COALESCE(line.discount, 0) as price_discounted,
            o.status as status,
            o.owner as owner,
            line.vat as vat,
            r.code as ref_code,
            line.discount as discount,
            line.discount_rate as discount_rate
        FROM pu_order_return_line line
        JOIN pu_order_return r ON line.order_return_id = r.id
        JOIN pu_order o ON r.order_id = o.id
        JOIN product p ON line.product = p.id
        JOIN pu_order_return_inventory t1 ON r.id = t1.id
        JOIN wh_inventory t2 ON t1.inventory = t2.id
        LEFT JOIN product_category cat ON p.category_id = cat.id
        LEFT JOIN res_unit u ON line.unit = u.id
        WHERE r.status = 10
        UNION ALL
        SELECT 
            o.supplier,
            r.created_at as order_date,
            o.code as order_code,
            0 as product_category,
            'Khác' as product_category_name,
            0 as product,
            line.category as product_code,
            line.reason as product_name,
            'Item' as product_unit,
            1 as product_items_per_box,
            1 as quantity,
            line.amount as price,
            line.amount as price_discounted,
            o.status as status,
            o.owner as owner,
            0 as vat,
            r.code as ref_code,
            0 as discount,
            0 as discount_rate
        FROM pu_order_return_fee line
        JOIN pu_order_return r ON line.order_return_id = r.id
        JOIN pu_order o ON r.order_id = o.id
        WHERE r.status <> 2
        `
        return this.pool.query(text);
    }
    async sync(){
        return this.init();
    }
    async write(args, options){}

    permissions(){
        return {
            sale: auth.VIEW_ORDER.id,
            read: auth.VIEW_ORDER.id,
        }
    }

    async _query(text, params){
        let rs = await this.pool.query({
            text, values: params
        });
        return rs.rows;
    }
}

module.exports = PuReport02;