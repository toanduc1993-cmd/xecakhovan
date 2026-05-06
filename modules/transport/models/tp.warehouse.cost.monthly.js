const { Model, DATATYPES } = require('template-core').models;
const auth = require('../auth');

/**
 * VIEW tp.warehouse.cost.monthly — 1 row / (month × warehouse), 12 tháng gần nhất.
 * Nguồn 5 KPI theo docs/report1.md:
 *   1. cost_per_kg_stock    = total_cost / avg_stock_weight         (VND/kg tồn)
 *   2. cost_per_kg_outbound = total_cost / outbound_weight          (VND/kg xuất)
 *   3. cost_per_m2          = total_cost / area_m2                  (VND/m²)
 *   4. labor_ratio_pct      = labor_cost / total_cost × 100         (%)
 *   5. cost_to_value_pct    = total_cost / outbound_value × 100     (%)
 *
 * SQL logic:
 *   - Stock at date (cho tồn đầu/cuối kỳ): copy pattern wh.report.instock_to_date
 *     (wh_inventory_line status=3 + receive_date < $date + last_instock_date >= $date).
 *   - Inbound/Outbound trong kỳ: copy pattern wh.report.inventory_between
 *     (status=3 cho in, status IN (2,3) cho out).
 *   - Outbound value = SUM(qty_base × product.list_price) trên outbound rows.
 *   - Cost: UNNEST wh_cost_config JSONB (labor/equipment/rental/operation) per warehouse+period.
 *
 * Lưu ý: dùng VIEW (realtime). Nếu performance không đạt, migrate sang MV + refresh cron.
 */
class TPWarehouseCostMonthly extends Model {
    constructor(db) {
        super('vw_tp_warehouse_cost_monthly', {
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
        this.name = 'tp.warehouse.cost.monthly';
    }

    async _drop() {}

    async search(domains, options) {
        // Dashboard filter customer/product_category KHÔNG áp dụng cho view này.
        const ignored = new Set(['customer', 'product_category', 'owner', 'group_id']);
        const filtered = (domains || []).filter(d => {
            if (!Array.isArray(d)) return true;
            const name = String(d[0]).replace('vw_tp_warehouse_cost_monthly.', '');
            return !ignored.has(name);
        });
        return super.search(filtered, options);
    }

    async init() {
        const text = `DROP VIEW IF EXISTS ${this.tableName} CASCADE;
        CREATE VIEW ${this.tableName} AS
        WITH months AS (
            SELECT (DATE_TRUNC('month', CURRENT_DATE) - (n || ' months')::interval)::date AS month_start
            FROM generate_series(0, 11) AS n
        ),
        wh_list AS (
            SELECT id, code, name, COALESCE(area_m2, 0)::numeric AS area_m2
            FROM wh_warehouse
            WHERE active = TRUE
        ),
        grid AS (
            SELECT m.month_start AS month,
                   w.id AS warehouse, w.code AS warehouse_code, w.name AS warehouse_name,
                   w.area_m2,
                   (m.month_start + INTERVAL '1 month' - INTERVAL '1 day')::date AS month_end_d,
                   (m.month_start + INTERVAL '1 month')::date                    AS next_month_start
            FROM months m
            CROSS JOIN wh_list w
        ),
        -- Pre-aggregate inventory_line theo (warehouse, date) để join clean vào grid.
        -- Stock tại thời điểm: status=3 + receive_date < $date + last_instock_date >= $date, join location (in location).
        line_stock AS (
            SELECT lo.warehouse,
                   il.receive_date,
                   il.last_instock_date,
                   CASE WHEN p.weight > 0 THEN p.weight * il.qty_base ELSE il.qty_base END AS weight_kg
            FROM wh_inventory_line il
            JOIN wh_location lo ON il.location = lo.id
            LEFT JOIN product p ON il.product = p.id
            WHERE il.status = 3
        ),
        stock_begin AS (
            SELECT g.month, g.warehouse,
                   COALESCE(SUM(ls.weight_kg), 0)::numeric AS stock_weight
            FROM grid g
            LEFT JOIN line_stock ls
                   ON ls.warehouse = g.warehouse
                  AND ls.receive_date < g.month
                  AND ls.last_instock_date >= g.month
            GROUP BY g.month, g.warehouse
        ),
        stock_end AS (
            SELECT g.month, g.warehouse,
                   COALESCE(SUM(ls.weight_kg), 0)::numeric AS stock_weight
            FROM grid g
            LEFT JOIN line_stock ls
                   ON ls.warehouse = g.warehouse
                  AND ls.receive_date < g.next_month_start
                  AND ls.last_instock_date >= g.next_month_start
            GROUP BY g.month, g.warehouse
        ),
        -- Inbound pre-agg: receive_date join theo location.warehouse (hàng vào kho).
        line_inbound AS (
            SELECT lo.warehouse,
                   il.receive_date,
                   CASE WHEN p.weight > 0 THEN p.weight * il.qty_base ELSE il.qty_base END AS weight_kg
            FROM wh_inventory_line il
            JOIN wh_location lo ON il.location = lo.id
            LEFT JOIN product p ON il.product = p.id
            WHERE il.status = 3
        ),
        inbound_agg AS (
            SELECT g.month, g.warehouse,
                   COALESCE(SUM(li.weight_kg), 0)::numeric AS inbound_weight
            FROM grid g
            LEFT JOIN line_inbound li
                   ON li.warehouse = g.warehouse
                  AND li.receive_date >= g.month
                  AND li.receive_date <  g.next_month_start
            GROUP BY g.month, g.warehouse
        ),
        -- Outbound pre-agg: ship_date join theo loc_from.warehouse (hàng rời kho).
        line_outbound AS (
            SELECT lof.warehouse,
                   il.ship_date,
                   CASE WHEN p.weight > 0 THEN p.weight * il.qty_base ELSE il.qty_base END AS weight_kg,
                   (il.qty_base * COALESCE(p.list_price, 0))::numeric AS value_vnd
            FROM wh_inventory_line il
            JOIN wh_location lof ON il.loc_from = lof.id
            LEFT JOIN product p ON il.product = p.id
            WHERE il.status IN (2, 3)
        ),
        outbound_agg AS (
            SELECT g.month, g.warehouse,
                   COALESCE(SUM(lo.weight_kg), 0)::numeric AS outbound_weight,
                   COALESCE(SUM(lo.value_vnd), 0)::numeric AS outbound_value
            FROM grid g
            LEFT JOIN line_outbound lo
                   ON lo.warehouse = g.warehouse
                  AND lo.ship_date >= g.month
                  AND lo.ship_date <  g.next_month_start
            GROUP BY g.month, g.warehouse
        ),
        -- Cost từ wh_cost_config (JSONB): labor = headcount × daily_rate × work_days, còn lại = monthly_cost
        cost_agg AS (
            SELECT g.month, g.warehouse,
                   COALESCE(labor.total,     0)::numeric AS labor_cost,
                   COALESCE(equipment.total, 0)::numeric AS equipment_cost,
                   COALESCE(rental.total,    0)::numeric AS rental_cost,
                   COALESCE(operation.total, 0)::numeric AS operation_cost
            FROM grid g
            LEFT JOIN wh_cost_config cfg
                   ON cfg.warehouse = g.warehouse
                  AND cfg.period    = g.month
            LEFT JOIN LATERAL (
                SELECT SUM(
                    COALESCE((elem->>'headcount')::numeric, 0)
                  * COALESCE((elem->>'daily_rate')::numeric, 0)
                  * COALESCE((elem->>'work_days')::numeric, 0)
                ) AS total
                FROM jsonb_array_elements(COALESCE(cfg.labor, '[]'::jsonb)) elem
            ) labor ON TRUE
            LEFT JOIN LATERAL (
                SELECT SUM(COALESCE((elem->>'monthly_cost')::numeric, 0)) AS total
                FROM jsonb_array_elements(COALESCE(cfg.equipment, '[]'::jsonb)) elem
            ) equipment ON TRUE
            LEFT JOIN LATERAL (
                SELECT SUM(COALESCE((elem->>'monthly_cost')::numeric, 0)) AS total
                FROM jsonb_array_elements(COALESCE(cfg.rental, '[]'::jsonb)) elem
            ) rental ON TRUE
            LEFT JOIN LATERAL (
                SELECT SUM(COALESCE((elem->>'monthly_cost')::numeric, 0)) AS total
                FROM jsonb_array_elements(COALESCE(cfg.operation, '[]'::jsonb)) elem
            ) operation ON TRUE
        )
        SELECT
            ROW_NUMBER() OVER (ORDER BY g.month, g.warehouse)::int AS id,
            g.month,
            g.warehouse,
            g.warehouse_code,
            g.warehouse_name,
            g.area_m2,
            (ca.labor_cost + ca.equipment_cost + ca.rental_cost + ca.operation_cost) AS total_cost,
            ca.labor_cost,
            ca.equipment_cost,
            ca.rental_cost,
            ca.operation_cost,
            sb.stock_weight AS stock_weight_begin,
            se.stock_weight AS stock_weight_end,
            ((sb.stock_weight + se.stock_weight) / 2.0) AS avg_stock_weight,
            ia.inbound_weight,
            oa.outbound_weight,
            oa.outbound_value,
            CASE WHEN (sb.stock_weight + se.stock_weight) > 0
                 THEN ROUND((ca.labor_cost + ca.equipment_cost + ca.rental_cost + ca.operation_cost)
                            / ((sb.stock_weight + se.stock_weight) / 2.0), 2)
                 ELSE 0 END AS cost_per_kg_stock,
            CASE WHEN oa.outbound_weight > 0
                 THEN ROUND((ca.labor_cost + ca.equipment_cost + ca.rental_cost + ca.operation_cost)
                            / oa.outbound_weight, 2)
                 ELSE 0 END AS cost_per_kg_outbound,
            CASE WHEN g.area_m2 > 0
                 THEN ROUND((ca.labor_cost + ca.equipment_cost + ca.rental_cost + ca.operation_cost)
                            / g.area_m2, 2)
                 ELSE 0 END AS cost_per_m2,
            CASE WHEN (ca.labor_cost + ca.equipment_cost + ca.rental_cost + ca.operation_cost) > 0
                 THEN ROUND(ca.labor_cost * 100.0
                            / (ca.labor_cost + ca.equipment_cost + ca.rental_cost + ca.operation_cost), 2)
                 ELSE 0 END AS labor_ratio_pct,
            CASE WHEN oa.outbound_value > 0
                 THEN ROUND((ca.labor_cost + ca.equipment_cost + ca.rental_cost + ca.operation_cost)
                            * 100.0 / oa.outbound_value, 4)
                 ELSE 0 END AS cost_to_value_pct
        FROM grid g
        LEFT JOIN cost_agg     ca ON ca.month = g.month AND ca.warehouse = g.warehouse
        LEFT JOIN stock_begin  sb ON sb.month = g.month AND sb.warehouse = g.warehouse
        LEFT JOIN stock_end    se ON se.month = g.month AND se.warehouse = g.warehouse
        LEFT JOIN inbound_agg  ia ON ia.month = g.month AND ia.warehouse = g.warehouse
        LEFT JOIN outbound_agg oa ON oa.month = g.month AND oa.warehouse = g.warehouse
        `;
        return this.pool.query(text);
    }

    async sync() { return this.init(); }
    async write() {}
    permissions() { return { read: auth.VIEW.id }; }
}

module.exports = TPWarehouseCostMonthly;
