const {Model, DATATYPES} = require('template-core').models;
const {registerSubqueryTarget} = require('template-core/db/utils');
const auth = require('../auth');

// Cho phép operator IN_SUBQUERY xuống sale_customer_group_member.customer.
// Dùng trong _resolveGroupFilter() — rewrite filter group_id/customer_group thành
// customer IN (SELECT customer FROM sale_customer_group_member WHERE customer_group ...).
registerSubqueryTarget('sale_customer_group_member', 'customer');

/**
 * mv_sale_gt_report — MATERIALIZED VIEW wrap lên vw_sale_gt_report.
 *
 * Mục đích: tăng tốc các dashboard phân tích (btnet-dashboards, BTNET-G3, toàn kênh).
 * Dữ liệu được refresh định kỳ qua sys.schedule (task: sale/tasks/refresh-gt-report.js).
 *
 * vw_sale_gt_report (VIEW gốc, realtime) vẫn được giữ cho các báo cáo tác nghiệp cũ.
 *
 * Độ trễ: theo cron_string của schedule (khuyến nghị mỗi 15 phút).
 * CONCURRENTLY refresh dùng unique index trên _mv_row_id.
 *
 * _depends_on: phải init sau vw_sale_gt_report.
 */
class SaleGTReportMV extends Model {
    constructor(db){
        super("mv_sale_gt_report", {
            _mv_row_id: {pk: true, datatype: DATATYPES.INTEGER, label: "MV Row"},
            customer: {datatype: DATATYPES.INTEGER, label: 'Khách hàng', relationship: {model: 'wh.customer'}},
            support: {datatype: DATATYPES.INTEGER, label: 'Nhân viên', relationship: {model: 'res.party'}},
            order_date: {datatype: DATATYPES.TIMESTAMPTZ, label: "Ngày tạo"},
            order_code: {datatype: DATATYPES.STRING, label: "Mã đơn hàng"},
            product_category: {datatype: DATATYPES.INTEGER, label: "Nhóm hàng", relationship: {model: 'bt.category'}},
            product_category_name: {datatype: DATATYPES.STRING, label: "Tên nhóm hàng"},
            product: {datatype: DATATYPES.INTEGER, label: "Sản phẩm", relationship: {model: 'product'}},
            product_code: {datatype: DATATYPES.STRING, label: "Mã sản phẩm"},
            product_name: {datatype: DATATYPES.STRING, label: "Tên sản phẩm"},
            product_unit: {datatype: DATATYPES.STRING, label: "ĐVT"},
            product_items_per_box: {datatype: DATATYPES.INTEGER, label: "SL/thùng"},
            product_issue_type: {datatype: DATATYPES.INTEGER, label: "Mã vụ việc"},
            default_unit: {datatype: DATATYPES.INTEGER, label: "ĐVT mặc định", relationship: {model: 'res.unit'}},
            price: {datatype: DATATYPES.FLOAT, label: "Giá"},
            price_discounted: {datatype: DATATYPES.FLOAT, label: "Giá sau CK"},
            status: {datatype: DATATYPES.INTEGER, label: "Trạng thái đơn"},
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
        this.name = "sale.gt.report.mv";
        this._depends_on = ['sale.gt.report', 'bt.product.category', 'bt.category'];
    }

    async _drop(){}

    /**
     * Virtual filter `group_id` / `customer_group`: MV không có cột nhóm KH.
     * Rewrite thành customer IN (SELECT ... FROM sale_customer_group_member WHERE ...)
     * — Postgres semi-join, không serialize ID list, không nhân rows (tránh double-count
     * SUM/COUNT khi 1 KH thuộc nhiều nhóm).
     */
    _resolveGroupFilter(domains){
        const out = [];
        for (const d of domains){
            if (!Array.isArray(d)) { out.push(d); continue; }
            const key = String(d[0]).replace('mv_sale_gt_report.', '');
            if (key !== 'group_id' && key !== 'customer_group') { out.push(d); continue; }
            const op = String(d[1]).toUpperCase();
            const val = d[2];
            let subFilter;
            if (op === 'IN' && Array.isArray(val)) {
                subFilter = [['customer_group', 'IN', val]];
            } else if (op === '=') {
                subFilter = [['customer_group', '=', val]];
            } else {
                out.push(d); continue;
            }
            out.push(['customer', 'IN_SUBQUERY', {
                table: 'sale_customer_group_member',
                column: 'customer',
                filter: subFilter,
            }]);
        }
        return out;
    }

    async search(domains, options){
        return super.search(this._resolveGroupFilter(domains || []), options);
    }

    async count(domains, options){
        return super.count(this._resolveGroupFilter(domains || []), options);
    }

    async init(){
        // Drop tất cả phụ thuộc (btnet-dashboards view) — chúng sẽ tự recreate sau.
        // product_category / product_category_name override bằng bt_product_category + bt_category
        // (dashboard BTNET phân loại theo nhóm hàng nội bộ của BT, không phải product.category).
        await this.pool.query(`DROP MATERIALIZED VIEW IF EXISTS ${this.tableName} CASCADE`);
        await this.pool.query(`
            CREATE MATERIALIZED VIEW ${this.tableName} AS
            SELECT ROW_NUMBER() OVER () AS _mv_row_id,
                v.customer, v.support, v.order_date, v.order_code,
                COALESCE(bpc.category, 0) AS product_category,
                COALESCE(NULLIF(bcat.level2, ''), NULLIF(bcat.level1, ''), 'Chưa phân loại') AS product_category_name,
                v.product, v.product_code, v.product_name, v.product_unit,
                v.product_items_per_box, v.product_issue_type,
                v.default_unit, v.price, v.price_discounted,
                v.status, v.owner, v.vat, v.qty_base, v.quantity,
                v.ref_code, v.discount, v.discount_rate,
                v.so_notes, v.sale_order_id
            FROM vw_sale_gt_report v
            LEFT JOIN bt_product_category bpc ON bpc.id = v.product
            LEFT JOIN bt_category bcat ON bcat.id = bpc.category
        `);
        await this.pool.query(`CREATE UNIQUE INDEX ${this.tableName}_pk ON ${this.tableName}(_mv_row_id)`);
        await this.pool.query(`CREATE INDEX ${this.tableName}_order_date ON ${this.tableName}(order_date)`);
        await this.pool.query(`CREATE INDEX ${this.tableName}_customer_date ON ${this.tableName}(customer, order_date)`);
        await this.pool.query(`CREATE INDEX ${this.tableName}_product ON ${this.tableName}(product)`);
        await this.pool.query(`CREATE INDEX ${this.tableName}_owner ON ${this.tableName}(owner)`);
        await this.pool.query(`CREATE INDEX ${this.tableName}_product_category ON ${this.tableName}(product_category)`);
    }

    async sync(){
        // Nếu MV đã tồn tại, không tái tạo (tránh build lại toàn bộ data mỗi lần restart).
        // Cần tái tạo cấu trúc → gọi init() thủ công hoặc DROP trực tiếp rồi restart.
        const rs = await this.pool.query({
            text: `SELECT 1 FROM pg_matviews WHERE matviewname = $1`,
            values: [this.tableName],
        });
        if (rs.rows.length > 0) {
            this.log.info({mv: this.tableName}, 'mv already exists, skip rebuild');
            return;
        }
        return this.init();
    }

    async write(){}

    /**
     * Refresh materialized view — gọi từ scheduled task.
     * CONCURRENTLY yêu cầu unique index (_mv_row_id_pk).
     */
    async refresh(){
        const t0 = Date.now();
        try {
            await this.pool.query(`REFRESH MATERIALIZED VIEW CONCURRENTLY ${this.tableName}`);
            this.log.info({ms: Date.now() - t0}, 'mv_sale_gt_report refreshed');
        } catch (e) {
            // Nếu concurrent refresh fail (VD: lock contention) → fallback non-concurrent.
            this.log.warn({err: e.message}, 'concurrent refresh failed, fallback to non-concurrent');
            await this.pool.query(`REFRESH MATERIALIZED VIEW ${this.tableName}`);
        }
    }

    permissions(){
        return {
            read: auth.GT_REPORT.id,
        };
    }
}

module.exports = SaleGTReportMV;
