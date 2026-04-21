const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');
const moment = require('moment');

/**
 * Phục vụ báo cáo chi tiết bán hàng nhưng tách sản phẩm combo thành các
 * sản phẩm chi tiết.
 * 
 * Dữ liệu lấy từ sale.gt.report ra, tất cả những báo cáo nào sử dụng sale.gt.report
 * thì đều có thể thay bằng bảng này.
 */

let issue_codes = {};

class BtReport004 extends Model {
    constructor(db){
        super("vw_bt_report_004", {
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
        this.name = "bt.report.004";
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
            l.customer,
            l.support,
            l.order_date,
            l.order_code,
            COALESCE(p.category_id, l.product_category) as product_category,
            COALESCE(cat.name, l.product_category_name) as product_category_name,
            COALESCE(pc.item, l.product) as product,
            COALESCE(p.code, l.product_code) as product_code,
            COALESCE(p.name, l.product_name) as product_name,
            COALESCE(u.display_name, l.product_unit) as product_unit,
            COALESCE(p.items_per_box, l.product_items_per_box) as product_items_per_box,
            l.product_issue_type,
            COALESCE(l.qty_base * pc.qty_unit, l.qty_base) as quantity,
            COALESCE(l.qty_base * pc.quantity, l.qty_base) as qty_base,
            COALESCE(pc.price, l.price) as price,            
            COALESCE(pc.price, l.price) - COALESCE(l.discount, 0) as price_discounted,
            l.status,
            l.owner,
            l.vat,
            l.ref_code,
            l.discount,
            l.discount_rate,
            p.default_uom as default_unit,
            l.so_notes,
            l.sale_order_id
        FROM vw_sale_gt_report l
        LEFT JOIN product_combo pc ON l.product = pc.product
        LEFT JOIN product p ON pc.item = p.id
        LEFT JOIN res_unit u ON pc.unit = u.id
        LEFT JOIN product_category cat ON p.category_id = cat.id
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
                if (name.indexOf(this.tableName + '.') == 0){
                    name = name.replace(this.tableName + '.', '')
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
                this.db.app.logger.warn({err: error.message, filter: name, value: d[2]}, 'bt.report.004 meta lookup failed');
            }
        }
        meta.party_name = meta.customer_name || meta.group_name;
        meta.party_code = meta.customer_code || meta.group_code;
        meta.party = `${meta.party_code}.${meta.party_name}`;
        return meta;
    }

    async _search(domains, opts, extra){
        const SaleOrder = this.db.getModel('sale.order');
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
        return rows;
    }

    /**
     * Bao cao ban hang chi tiet
     */
    async sale(domains, opts){
        return this.search(domains, opts);
    }
}

module.exports = BtReport004;