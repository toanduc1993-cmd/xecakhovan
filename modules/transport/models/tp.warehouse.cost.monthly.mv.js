const { Model, DATATYPES } = require('template-core').models;
const auth = require('../auth');

/**
 * mv_tp_warehouse_cost_monthly — MATERIALIZED VIEW wrap lên vw_tp_warehouse_cost_monthly.
 *
 * VIEW gốc scan wh_inventory_line 4 lần (line_stock × 2 cho begin/end, line_inbound,
 * line_outbound) × 12 tháng × N kho — quá nặng cho mỗi request dashboard.
 *
 * MV này refresh định kỳ qua sys.schedule (task: transport/tasks/refresh-cost-report.js).
 * Dữ liệu chi phí kho đổi theo tháng → cron khuyến nghị 1 lần/giờ là dư.
 *
 * CONCURRENTLY refresh dùng unique index trên id (ROW_NUMBER ổn định theo ORDER BY).
 *
 * _depends_on: phải init sau vw_tp_warehouse_cost_monthly.
 */
class TPWarehouseCostMonthlyMV extends Model {
    constructor(db) {
        super('mv_tp_warehouse_cost_monthly', {
            id:                    { pk: true, datatype: DATATYPES.INTEGER, label: 'ID' },
            month:                 { datatype: DATATYPES.DATE, label: 'Tháng' },
            warehouse:             { datatype: DATATYPES.INTEGER, label: 'Kho', relationship: { model: 'wh.warehouse' } },
            warehouse_code:        { datatype: DATATYPES.STRING, label: 'Mã kho' },
            warehouse_name:        { datatype: DATATYPES.STRING, label: 'Tên kho' },
            area_m2:               { datatype: DATATYPES.DECIMAL, label: 'Diện tích (m²)' },
            total_cost:            { datatype: DATATYPES.DECIMAL, label: 'Tổng CP kho' },
            labor_cost:            { datatype: DATATYPES.DECIMAL, label: 'CP nhân sự' },
            equipment_cost:        { datatype: DATATYPES.DECIMAL, label: 'CP thiết bị' },
            rental_cost:           { datatype: DATATYPES.DECIMAL, label: 'CP thuê kho' },
            operation_cost:        { datatype: DATATYPES.DECIMAL, label: 'CP vận hành' },
            stock_weight_begin:    { datatype: DATATYPES.DECIMAL, label: 'Tồn đầu kỳ (kg)' },
            stock_weight_end:      { datatype: DATATYPES.DECIMAL, label: 'Tồn cuối kỳ (kg)' },
            avg_stock_weight:      { datatype: DATATYPES.DECIMAL, label: 'Tồn TB (kg)' },
            inbound_weight:        { datatype: DATATYPES.DECIMAL, label: 'Nhập (kg)' },
            outbound_weight:       { datatype: DATATYPES.DECIMAL, label: 'Xuất (kg)' },
            outbound_value:        { datatype: DATATYPES.DECIMAL, label: 'Giá trị xuất (VND)' },
            cost_per_kg_stock:     { datatype: DATATYPES.DECIMAL, label: 'CP / kg tồn' },
            cost_per_kg_outbound:  { datatype: DATATYPES.DECIMAL, label: 'CP / kg xuất' },
            cost_per_m2:           { datatype: DATATYPES.DECIMAL, label: 'CP / m²' },
            labor_ratio_pct:       { datatype: DATATYPES.DECIMAL, label: '% CP nhân sự' },
            cost_to_value_pct:     { datatype: DATATYPES.DECIMAL, label: '% CP / giá trị xuất' },
        }, db);
        this.name = 'tp.warehouse.cost.monthly.mv';
        this._depends_on = ['tp.warehouse.cost.monthly'];
    }

    async _drop() {}

    async search(domains, options) {
        // Dashboard filter chung (customer/product_category/owner/group_id) không áp
        // dụng cho view cost — bỏ qua thay vì throw.
        const ignored = new Set(['customer', 'product_category', 'owner', 'group_id']);
        const filtered = (domains || []).filter(d => {
            if (!Array.isArray(d)) return true;
            const name = String(d[0]).replace('mv_tp_warehouse_cost_monthly.', '');
            return !ignored.has(name);
        });
        return super.search(filtered, options);
    }

    async init() {
        await this.pool.query(`DROP MATERIALIZED VIEW IF EXISTS ${this.tableName} CASCADE`);
        await this.pool.query(`
            CREATE MATERIALIZED VIEW ${this.tableName} AS
            SELECT * FROM vw_tp_warehouse_cost_monthly
        `);
        await this.pool.query(`CREATE UNIQUE INDEX ${this.tableName}_pk ON ${this.tableName}(id)`);
        await this.pool.query(`CREATE INDEX ${this.tableName}_month ON ${this.tableName}(month)`);
        await this.pool.query(`CREATE INDEX ${this.tableName}_warehouse_month ON ${this.tableName}(warehouse, month)`);
    }

    async sync() {
        const rs = await this.pool.query({
            text: `SELECT 1 FROM pg_matviews WHERE matviewname = $1`,
            values: [this.tableName],
        });
        if (rs.rows.length > 0) {
            this.log.info({ mv: this.tableName }, 'mv already exists, skip rebuild');
            return;
        }
        return this.init();
    }

    async write() {}

    async refresh() {
        const t0 = Date.now();
        try {
            await this.pool.query(`REFRESH MATERIALIZED VIEW CONCURRENTLY ${this.tableName}`);
            this.log.info({ ms: Date.now() - t0 }, 'mv_tp_warehouse_cost_monthly refreshed');
        } catch (e) {
            this.log.warn({ err: e.message }, 'concurrent refresh failed, fallback to non-concurrent');
            await this.pool.query(`REFRESH MATERIALIZED VIEW ${this.tableName}`);
        }
    }

    permissions() { return { read: auth.VIEW.id }; }
}

module.exports = TPWarehouseCostMonthlyMV;
