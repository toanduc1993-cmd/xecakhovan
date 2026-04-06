const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');
const moment = require('moment');

const SaleOrder = require('./sale.order');
let issue_codes = {};
class SaleGTReport extends Model {
    constructor(db){
        super("vw_sale_report_combo", {
            customer: {datatype: DATATYPES.INTEGER, label: 'Khách hàng', relationship: {model: 'wh.customer'}},
            support: {datatype: DATATYPES.INTEGER, label: 'Nhân viên', relationship: {model: 'res.party'}},
            order_date: {datatype: DATATYPES.TIMESTAMPTZ, label: "Ngày tạo"},
            order_code: {datatype: DATATYPES.STRING, label: "Mã đơn hàng"},
            product_category: {datatype: DATATYPES.INTEGER, label: "Nhóm hàng", relationship: {model: 'product.category'}},
            default_unit: {datatype: DATATYPES.INTEGER, label: "ĐVT mặc định", relationship: {model: 'res.unit'}},
            product: {datatype: DATATYPES.INTEGER, label: "Sản phẩm", relationship: {model: 'product'}},
            product_issue_type: {datatype: DATATYPES.INTEGER, label: "Mã vụ việc"},
            price: {datatype: DATATYPES.FLOAT, label: "Giá"},
            price_discounted: {datatype: DATATYPES.FLOAT, label: "Giá sau CK"},
            owner: {datatype: DATATYPES.INTEGER, relationship: {model: 'wh.storer'}, label: "Chủ hàng"},
            vat: {datatype: DATATYPES.FLOAT, label: "VAT"},
            qty_base: {datatype: DATATYPES.FLOAT, label: "Số lượng cơ bản"},
            quantity: {datatype: DATATYPES.FLOAT, label: "Số lượng"},
            ref_code: {datatype: DATATYPES.STRING, label: "Mã PX/Đơn trả"},
            discount: {datatype: DATATYPES.FLOAT, label: "Giá trị CK"},
            discount_rate: {datatype: DATATYPES.PERCENT, label: "Tỉ lệ CK"},
            value_discounted: {datatype: DATATYPES.FLOAT, label: "Giá trị sau ck", sql: "price_discounted * quantity * (1 + vat/100)"},
            value_no_vat: {datatype: DATATYPES.FLOAT, label: "Giá trị không VAT", sql: "price * quantity"},
            value: {datatype: DATATYPES.FLOAT, label: "Giá trị có VAT", sql: "price * quantity * (1 + vat/100)"},
            so_notes: {datatype: DATATYPES.STRING, label: "Ghi chú đơn hàng"},
            sale_order_id: {datatype: DATATYPES.INTEGER, label: "ID đơn bán"},
        }, db);
        this.name = "sale.report.combo";
        this.update_issue_code();

        let that = this;
        db.on('res.enum:change', function(data){
            if (data.id && data.id.indexOf('sale.issue-type.') >= 0){
                that.update_issue_code();
            }
        });
    }
    async _drop(){}
    async init(){
        let text = `DROP VIEW IF EXISTS ${this.tableName};
        CREATE VIEW ${this.tableName} AS
        SELECT 
            distinct on (line.order_line_id)
            o.customer as customer,
            o.support as support,
            lia.effective_date as order_date,
            o.code as order_code,
            COALESCE(p.category_id, 0) as product_category,
            COALESCE(cat.name, 'Khác') as product_category_name,
            ol.product as product,
            p.code as product_code,
            p.name as product_name,
            u.display_name as product_unit,
            COALESCE(p.items_per_box, 1) as product_items_per_box,
            CASE 
                WHEN ol.issue_code = 2 THEN 0
                WHEN ol.issue_code = 3 THEN 1
                WHEN ol.issue_code > 0 THEN ol.issue_code
                ELSE 0
            END as product_issue_type,
            ol.quantity as quantity,
            ol.qty_base,
            ol.price as price,
            ol.price - COALESCE(ol.discount, 0) as price_discounted,
            o.status as status,
            o.owner as owner,
            ol.vat as vat,
            wh_inventory.code as ref_code,
            ol.discount as discount,
            ol.discount_rate as discount_rate,
            p.default_uom as default_unit,
            o.notes as so_notes,
            o.id as sale_order_id
        FROM sale_liability_line line
        JOIN sale_liability lia ON line.liability = lia.id
        JOIN sale_order o ON lia.sale_order = o.id
        LEFT JOIN wh_inventory ON lia.inventory = wh_inventory.id
        LEFT JOIN sale_order_line ol ON ol.id = line.order_line_id
        LEFT JOIN product p ON ol.product = p.id
        LEFT JOIN product_category cat ON p.category_id = cat.id
        LEFT JOIN res_unit u ON ol.unit = u.id
        WHERE lia.effective_date IS NOT NULL AND line.order_line_id IS NOT NULL AND p.code <> line.code
        UNION ALL
        SELECT 
            o.customer as customer,
            o.support as support,
            lia.effective_date as order_date,
            o.code as order_code,
            COALESCE(p.category_id, 0) as product_category,
            COALESCE(cat.name, 'Khác') as product_category_name,
            ol.product as product,
            line.code as product_code,
            line.name as product_name,
            line.unit as product_unit,
            COALESCE(p.items_per_box, 1) as product_items_per_box,
            CASE 
                WHEN ol.issue_code = 2 THEN 0
                WHEN ol.issue_code = 3 THEN 1
                WHEN ol.issue_code > 0 THEN ol.issue_code
                ELSE 0
            END as product_issue_type,
            line.quantity as quantity,
            CASE 
                WHEN ol.quantity > 0 THEN line.quantity * ol.qty_base / ol.quantity
                ELSE 0
            END as qty_base,
            line.price as price,
            line.price - COALESCE(line.discount, 0) as price_discounted,
            o.status as status,
            o.owner as owner,
            line.vat as vat,
            wh_inventory.code as ref_code,
            line.discount as discount,
            line.discount_rate as discount_rate,
            p.default_uom as default_unit,
            o.notes as so_notes,
            o.id as sale_order_id
        FROM sale_liability_line line
        JOIN sale_liability lia ON line.liability = lia.id
        JOIN sale_order o ON lia.sale_order = o.id
        LEFT JOIN wh_inventory ON lia.inventory = wh_inventory.id
        LEFT JOIN sale_order_line ol ON ol.id = line.order_line_id
        LEFT JOIN product p ON ol.product = p.id
        LEFT JOIN product_category cat ON p.category_id = cat.id
        WHERE lia.effective_date IS NOT NULL AND (p.code = line.code OR line.order_line_id IS NULL)
        UNION ALL
        SELECT 
            o.customer as customer,
            o.support as support,
            r.effective_date as order_date,
            o.code as order_code,
            p.category_id as product_category,
            cat.name as product_category_name,
            line.product as product,
            p.code as product_code,
            p.name as product_name,
            u.display_name as product_unit,
            p.items_per_box as product_items_per_box,
            invl.issue_code as product_issue_type,
            -line.quantity_return as quantity,
            -line.quantity_return * invl.qty_base / invl.quantity as qty_base,
            line.price as price,
            line.price - COALESCE(line.discount, 0) as price_discounted,
            o.status as status,
            o.owner as owner,
            line.vat as vat,
            r.code as ref_code,
            line.discount as discount,
            line.discount_rate as discount_rate,
            p.default_uom as default_unit,
            o.notes as so_notes,
            o.id as sale_order_id
        FROM sale_order_return_line line
        JOIN sale_order_return r ON line.order_return_id = r.id
        JOIN sale_order o ON r.order_id = o.id
        JOIN product p ON line.product = p.id
        LEFT JOIN wh_inventory_line invl ON line.inventory_line_id = invl.id
        LEFT JOIN product_category cat ON p.category_id = cat.id
        LEFT JOIN res_unit u ON line.unit = u.id
        WHERE r.status <> 2
        UNION ALL
        SELECT 
            o.customer as customer,
            o.support as support,
            r.effective_date as order_date,
            o.code as order_code,
            0 as product_category,
            'Khác' as product_category_name,
            0 as product,
            line.category as product_code,
            line.reason as product_name,
            'Item' as product_unit,
            1 as product_items_per_box,
            0 as product_issue_type,
            1 as quantity,
            1 as qty_base,
            line.amount as price,
            line.amount as price_discounted,
            o.status as status,
            o.owner as owner,
            0 as vat,
            r.code as ref_code,
            0 as discount,
            0 as discount_rate,
            0 as default_unit,
            o.notes as so_notes,
            o.id as sale_order_id
        FROM sale_order_return_fee line
        JOIN sale_order_return r ON line.order_return_id = r.id
        JOIN sale_order o ON r.order_id = o.id
        WHERE r.status <> 2
        UNION ALL
        SELECT 
            o.customer as customer,
            o.support as support,
            r.effective_date as order_date,
            o.code as order_code,
            0 as product_category,
            'Chiết khấu' as product_category_name,
            0 as product,
            'CK' as product_code,
            'Chiết khấu' as product_name,
            'Item' as product_unit,
            1 as product_items_per_box,
            0 as product_issue_type,
            1 as quantity,
            1 as qty_base,
            r.discount as price,
            r.discount as price_discounted,
            o.status as status,
            o.owner as owner,
            0 as vat,
            r.code as ref_code,
            0 as discount,
            0 as discount_rate,
            0 as default_unit,
            o.notes as so_notes,
            o.id as sale_order_id
        FROM sale_order_return r
        JOIN sale_order o ON r.order_id = o.id
        WHERE r.status <> 2 AND r.discount > 0
        `
        return this.pool.query(text);
    }
    async sync(){
        return this.init();
    }
    async write(args, options){}

    week_label(n, f){
        return moment(n).format(f);
    }

    permissions(){
        return {
            sale: auth.GT_REPORT.id,
            read: auth.GT_REPORT.id,
            week_label: true,
        }
    }

    async _query(text, params){
        let rs = await this.pool.query({
            text, values: params
        });
        return rs.rows;
    }

    async update_issue_code(){
        const Enum = this.db.getModel('res.enum');
        const enums = await Enum.search([
            ['category', '=', 'sale.issue-types']
        ]);
        for(let e of enums){
            issue_codes[e.evalue] = e;
        }
    }
    to_issue_code(type){
        let e = issue_codes[type];
        if (e){
            return e.name;
        }
        return 'Bán';
    }

    async search_meta(domains){
        let meta = {};
        for(let d of domains){
            try {
                let name = d[0];
                if (name.indexOf('vw_sale_gt_report.') == 0){
                    name = name.replace('vw_sale_gt_report.', '')
                }
                if (name == 'order_date'){
                    if (d[1] == '>='){
                        meta.start_date = new Date(d[2])
                    }else if (d[1] == '<='){
                        meta.end_date = new Date(d[2])
                    }
                }else if (name.indexOf('.customer_group') >= 0){
                    const Group = this.db.getModel('sale.customer.group');
                    const group = await Group.findById(d[2]);
                    meta.group_name = group.name;
                    meta.group_code = group.code;
                }else if (name == 'customer'){
                    const Customer = this.db.getModel('wh.customer');
                    const customer = await Customer.findById(d[2]);
                    meta.customer_name = customer.name;
                    meta.customer_code = customer.code;
                }
            } catch (error) {
            }
        }
        meta.party_name = meta.customer_name || meta.group_name;
        meta.party_code = meta.customer_code || meta.group_code;
        meta.party = `${meta.party_code}.${meta.party_name}`;
        return meta;
    }

    async _search(domains, opts, extra){

        if (opts.joins){
            let join_to_gm = opts.joins.find(j => j.to == 'sale.customer.group.member');
            if (join_to_gm){
                //dieu kien tim kiem phai co khach hang hoac nhom khach hang
                let d = domains.find(d => d[0] == `${join_to_gm.as}.customer_group` || d[0] == 'vw_sale_gt_report.customer');
                if (!d){
                    return [
                    ]
                }
            }
        }

        let rows = await super._search(domains, opts, extra);
        for(let row of rows){
            if (row.product_issue_type != undefined){
                row.product_issue_code = this.to_issue_code(row.product_issue_type);
            }
            if (row.status != undefined){
                let _status = SaleOrder.STATUS._properties[row.status];
                row.status_text = _status ? _status.text : row.status;
            }
            if (opts.summary){
                row.cost = row.quantity * row.price_discounted * (1 + row.vat / 100);
            }
        }
        // if (opts.summary){
        //     let sopts = Object.assign({}, opts);
        //     delete sopts.orderBy;
        //     delete sopts.order_by;
        //     let sum = await super._search(domains, sopts, {
        //         select: 'SUM(vw_sale_gt_report.quantity) as quantity, SUM(vw_sale_gt_report.quantity * vw_sale_gt_report.price_discounted * (1 + vw_sale_gt_report.vat / 100)) as cost'});
        //     rows.push({
        //         quantity: sum[0].quantity || 0,
        //         cost: sum[0].cost || 0,
        //         order_code: 'Tổng',
        //         _is_summary: true,
        //     });
        // }
        return rows;
    }

    /**
     * Bao cao ban hang chi tiet
     */
    async sale(domains, opts){
        return this.search(domains, opts);
    }
}

module.exports = SaleGTReport;