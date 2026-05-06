const { Model, DATATYPES } = require('template-core').models;
const auth = require('../auth');

/**
 * VIEW tp.warehouse.cost.latest — 1 row tổng hợp tháng mới nhất có data.
 *
 * Mục đích: backed cho KPI cards "TP-CPKho - KPI latest". Trước đây basic group by
 * (month, warehouse) rồi script JS filter tháng + SUM qua kho — query 12 × N rows
 * về Node mỗi lần load dashboard. View này tính sẵn ở SQL → basic chỉ SELECT 1 row,
 * không cần script.
 *
 * "Latest month" = MAX(month) WHERE total_cost > 0 OR outbound_weight > 0
 *                              OR outbound_value > 0
 *  (fallback: MAX(month) tuyệt đối nếu chưa có data nào).
 *
 * Reads từ mv_tp_warehouse_cost_monthly (nhanh) — không scan lại VIEW gốc.
 *
 * _depends_on: phải init sau mv_tp_warehouse_cost_monthly.
 */
class TPWarehouseCostLatest extends Model {
    constructor(db) {
        super('vw_tp_warehouse_cost_latest', {
            id:                    { pk: true, datatype: DATATYPES.INTEGER, label: 'ID' },
            latest_month:          { datatype: DATATYPES.DATE, label: 'Tháng' },
            total_cost:            { datatype: DATATYPES.DECIMAL, label: 'Tổng CP kho' },
            labor_cost:            { datatype: DATATYPES.DECIMAL, label: 'CP nhân sự' },
            equipment_cost:        { datatype: DATATYPES.DECIMAL, label: 'CP thiết bị' },
            rental_cost:           { datatype: DATATYPES.DECIMAL, label: 'CP thuê kho' },
            operation_cost:        { datatype: DATATYPES.DECIMAL, label: 'CP vận hành' },
            avg_stock_weight:      { datatype: DATATYPES.DECIMAL, label: 'Tồn TB (kg)' },
            outbound_weight:       { datatype: DATATYPES.DECIMAL, label: 'Xuất (kg)' },
            outbound_value:        { datatype: DATATYPES.DECIMAL, label: 'Giá trị xuất (VND)' },
            area_m2:               { datatype: DATATYPES.DECIMAL, label: 'Diện tích (m²)' },
            cost_per_kg_stock:     { datatype: DATATYPES.DECIMAL, label: 'CP / kg tồn' },
            cost_per_kg_outbound:  { datatype: DATATYPES.DECIMAL, label: 'CP / kg xuất' },
            cost_per_m2:           { datatype: DATATYPES.DECIMAL, label: 'CP / m²' },
            labor_ratio_pct:       { datatype: DATATYPES.DECIMAL, label: '% CP nhân sự' },
            cost_to_value_pct:     { datatype: DATATYPES.DECIMAL, label: '% CP / giá trị xuất' },
        }, db);
        this.name = 'tp.warehouse.cost.latest';
        this._depends_on = ['tp.warehouse.cost.monthly.mv'];
    }

    async _drop() {}

    async search(domains, options) {
        // Dashboard chung filter customer/product_category/owner/group_id KHÔNG áp dụng.
        const ignored = new Set(['customer', 'product_category', 'owner', 'group_id']);
        const filtered = (domains || []).filter(d => {
            if (!Array.isArray(d)) return true;
            const name = String(d[0]).replace('vw_tp_warehouse_cost_latest.', '');
            return !ignored.has(name);
        });
        return super.search(filtered, options);
    }

    async init() {
        const text = `DROP VIEW IF EXISTS ${this.tableName} CASCADE;
        CREATE VIEW ${this.tableName} AS
        WITH active_month AS (
            SELECT MAX(month) AS m
            FROM mv_tp_warehouse_cost_monthly
            WHERE total_cost > 0 OR outbound_weight > 0 OR outbound_value > 0
        ),
        any_month AS (
            SELECT MAX(month) AS m FROM mv_tp_warehouse_cost_monthly
        ),
        target AS (
            SELECT COALESCE((SELECT m FROM active_month), (SELECT m FROM any_month)) AS m
        ),
        agg AS (
            SELECT
                t.m AS latest_month,
                COALESCE(SUM(c.total_cost),       0)::numeric AS total_cost,
                COALESCE(SUM(c.labor_cost),       0)::numeric AS labor_cost,
                COALESCE(SUM(c.equipment_cost),   0)::numeric AS equipment_cost,
                COALESCE(SUM(c.rental_cost),      0)::numeric AS rental_cost,
                COALESCE(SUM(c.operation_cost),   0)::numeric AS operation_cost,
                COALESCE(SUM(c.avg_stock_weight), 0)::numeric AS avg_stock_weight,
                COALESCE(SUM(c.outbound_weight),  0)::numeric AS outbound_weight,
                COALESCE(SUM(c.outbound_value),   0)::numeric AS outbound_value,
                COALESCE(SUM(c.area_m2),          0)::numeric AS area_m2
            FROM target t
            LEFT JOIN mv_tp_warehouse_cost_monthly c ON c.month = t.m
            GROUP BY t.m
        )
        SELECT
            1 AS id,
            a.latest_month,
            a.total_cost, a.labor_cost, a.equipment_cost, a.rental_cost, a.operation_cost,
            a.avg_stock_weight, a.outbound_weight, a.outbound_value, a.area_m2,
            CASE WHEN a.avg_stock_weight > 0
                 THEN ROUND(a.total_cost / a.avg_stock_weight, 0)
                 ELSE 0 END AS cost_per_kg_stock,
            CASE WHEN a.outbound_weight > 0
                 THEN ROUND(a.total_cost / a.outbound_weight, 0)
                 ELSE 0 END AS cost_per_kg_outbound,
            CASE WHEN a.area_m2 > 0
                 THEN ROUND(a.total_cost / a.area_m2, 0)
                 ELSE 0 END AS cost_per_m2,
            CASE WHEN a.total_cost > 0
                 THEN ROUND(a.labor_cost * 100.0 / a.total_cost, 2)
                 ELSE 0 END AS labor_ratio_pct,
            CASE WHEN a.outbound_value > 0
                 THEN ROUND(a.total_cost * 100.0 / a.outbound_value, 4)
                 ELSE 0 END AS cost_to_value_pct
        FROM agg a
        `;
        return this.pool.query(text);
    }

    async sync() { return this.init(); }
    async write() {}
    permissions() { return { read: auth.VIEW.id }; }
}

module.exports = TPWarehouseCostLatest;
