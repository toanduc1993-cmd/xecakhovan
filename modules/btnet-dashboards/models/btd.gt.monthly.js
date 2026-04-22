const { Model, DATATYPES } = require('template-core').models;
const auth = require('../auth');

/**
 * View btd.gt.monthly — 1 row / tháng.
 * Pre-compute các metric tháng dùng cho Dashboard "Báo cáo nhóm 3":
 *   - active_buyers    : COUNT(DISTINCT customer) mua trong tháng
 *   - order_count      : COUNT(DISTINCT order_code) tháng
 *   - total_customers  : tổng số wh_customer (constant)
 *   - buyer_ratio      : active_buyers / total_customers (%)
 *   - retention_rate   : % KH mua tháng trước quay lại mua tháng này
 *   - inactive_count   : KH không có đơn trong 2 tháng gần nhất (tính đến tháng này)
 *
 * Ghi chú: view là global (không breakdown theo owner/customer), nên dashboard
 * filter owner/customer/product_category KHÔNG áp dụng cho 3 visuals dùng view này.
 * `search()` đã loại các filter này để tránh lỗi "column does not exist".
 */
class BTDGTMonthly extends Model {
    constructor(db) {
        super('mv_btd_gt_monthly', {
            id:                  { pk: true, datatype: DATATYPES.INTEGER, label: 'ID' },
            month:               { datatype: DATATYPES.DATE, label: 'Tháng' },
            order_count:         { datatype: DATATYPES.INTEGER, label: 'Số đơn hàng' },
            active_buyers:       { datatype: DATATYPES.INTEGER, label: 'Số KH mua' },
            total_customers:     { datatype: DATATYPES.INTEGER, label: 'Tổng thành viên' },
            buyer_ratio:         { datatype: DATATYPES.DECIMAL, label: 'Tỷ lệ KH mua (%)' },
            retention_rate:      { datatype: DATATYPES.DECIMAL, label: 'Tỷ lệ mua lại (%)' },
            inactive_count:      { datatype: DATATYPES.INTEGER, label: 'KH không PS doanh thu (2 tháng)' },
            new_customers:       { datatype: DATATYPES.INTEGER, label: 'KH mới' },
            returning_customers: { datatype: DATATYPES.INTEGER, label: 'KH cũ' },
            new_revenue:         { datatype: DATATYPES.DECIMAL, label: 'DT KH mới' },
            returning_revenue:   { datatype: DATATYPES.DECIMAL, label: 'DT KH cũ' },
            freq_1_order:        { datatype: DATATYPES.INTEGER, label: 'KH có 1 đơn' },
            freq_2_3_orders:     { datatype: DATATYPES.INTEGER, label: 'KH có 2-3 đơn' },
            freq_4_plus_orders:  { datatype: DATATYPES.INTEGER, label: 'KH có 4+ đơn' },
            recency_lt7:         { datatype: DATATYPES.INTEGER, label: 'Recency < 7 ngày' },
            recency_7_30:        { datatype: DATATYPES.INTEGER, label: 'Recency 7-30 ngày' },
            recency_gt30:        { datatype: DATATYPES.INTEGER, label: 'Recency > 30 ngày' },
        }, db);
        this.name = 'btd.gt.monthly';
    }

    async _drop() {}

    async search(domains, options) {
        const ignored = new Set(['owner', 'customer', 'product_category']);
        const filtered = (domains || []).filter(
            d => !Array.isArray(d) || !ignored.has(d[0]) && !ignored.has(String(d[0]).replace('mv_btd_gt_monthly.', ''))
        );
        return super.search(filtered, options);
    }

    async init() {
        await this.pool.query(`DROP MATERIALIZED VIEW IF EXISTS ${this.tableName} CASCADE`);
        await this.pool.query(`DROP VIEW IF EXISTS ${this.tableName} CASCADE`);
        const text = `CREATE MATERIALIZED VIEW ${this.tableName} AS
        WITH
        monthly_buyers AS (
            SELECT
                DATE_TRUNC('month', gt.order_date AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS month,
                gt.customer
            FROM mv_sale_gt_report gt
            WHERE gt.order_date IS NOT NULL AND gt.customer IS NOT NULL
            GROUP BY 1, 2
        ),
        monthly_orders AS (
            SELECT
                DATE_TRUNC('month', gt.order_date AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS month,
                COUNT(DISTINCT gt.order_code)::int AS order_count,
                COUNT(DISTINCT gt.customer)::int   AS active_buyers
            FROM mv_sale_gt_report gt
            WHERE gt.order_date IS NOT NULL
            GROUP BY 1
        ),
        retention AS (
            SELECT
                curr.month,
                COUNT(DISTINCT prev.customer)::int AS prev_total,
                COUNT(DISTINCT CASE WHEN cu.customer IS NOT NULL THEN prev.customer END)::int AS retained_buyers
            FROM monthly_buyers curr
            LEFT JOIN monthly_buyers prev
                ON prev.month = (curr.month - INTERVAL '1 month')::date
            LEFT JOIN monthly_buyers cu
                ON cu.month = curr.month
               AND cu.customer = prev.customer
            GROUP BY curr.month
        ),
        inactive AS (
            SELECT
                mo.month,
                (SELECT COUNT(*)::int FROM wh_customer)
                    - COUNT(DISTINCT mb.customer)::int AS inactive_count
            FROM monthly_orders mo
            LEFT JOIN monthly_buyers mb
                ON mb.month >= (mo.month - INTERVAL '2 months')::date
               AND mb.month <= mo.month
            GROUP BY mo.month
        ),
        first_orders AS (
            SELECT gt.customer, MIN(gt.order_date) AS first_order_at
            FROM mv_sale_gt_report gt
            WHERE gt.customer IS NOT NULL AND gt.order_date IS NOT NULL
            GROUP BY gt.customer
        ),
        monthly_new_returning AS (
            SELECT
                DATE_TRUNC('month', gt.order_date AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS month,
                COUNT(DISTINCT CASE
                    WHEN DATE_TRUNC('month', fo.first_order_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
                       = DATE_TRUNC('month', gt.order_date    AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
                    THEN gt.customer END)::int AS new_customers,
                COUNT(DISTINCT CASE
                    WHEN DATE_TRUNC('month', fo.first_order_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
                       < DATE_TRUNC('month', gt.order_date    AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
                    THEN gt.customer END)::int AS returning_customers,
                COALESCE(SUM(CASE
                    WHEN DATE_TRUNC('month', fo.first_order_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
                       = DATE_TRUNC('month', gt.order_date    AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
                    THEN gt.quantity * gt.price_discounted * (1 + COALESCE(gt.vat,0) / 100)
                    ELSE 0 END), 0)::numeric AS new_revenue,
                COALESCE(SUM(CASE
                    WHEN DATE_TRUNC('month', fo.first_order_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
                       < DATE_TRUNC('month', gt.order_date    AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
                    THEN gt.quantity * gt.price_discounted * (1 + COALESCE(gt.vat,0) / 100)
                    ELSE 0 END), 0)::numeric AS returning_revenue
            FROM mv_sale_gt_report gt
            JOIN first_orders fo ON fo.customer = gt.customer
            WHERE gt.order_date IS NOT NULL AND gt.customer IS NOT NULL
            GROUP BY 1
        ),
        monthly_counts AS (
            SELECT
                DATE_TRUNC('month', gt.order_date AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS month,
                gt.customer,
                COUNT(DISTINCT gt.order_code)::int AS n_orders
            FROM mv_sale_gt_report gt
            WHERE gt.order_date IS NOT NULL AND gt.customer IS NOT NULL
            GROUP BY 1, 2
        ),
        frequency_segments AS (
            SELECT
                month,
                COUNT(CASE WHEN n_orders = 1          THEN 1 END)::int AS freq_1_order,
                COUNT(CASE WHEN n_orders BETWEEN 2 AND 3 THEN 1 END)::int AS freq_2_3_orders,
                COUNT(CASE WHEN n_orders >= 4         THEN 1 END)::int AS freq_4_plus_orders
            FROM monthly_counts
            GROUP BY month
        ),
        member_monthly_last AS (
            SELECT
                DATE_TRUNC('month', gt.order_date AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS month,
                (DATE_TRUNC('month', gt.order_date AT TIME ZONE 'Asia/Ho_Chi_Minh') + INTERVAL '1 month - 1 day')::date AS month_end,
                gt.customer,
                MAX(gt.order_date)::date AS last_order_date
            FROM mv_sale_gt_report gt
            WHERE gt.order_date IS NOT NULL AND gt.customer IS NOT NULL
            GROUP BY 1, 2, 3
        ),
        recency_segments AS (
            SELECT
                month,
                COUNT(CASE WHEN (month_end - last_order_date) < 7              THEN 1 END)::int AS recency_lt7,
                COUNT(CASE WHEN (month_end - last_order_date) BETWEEN 7 AND 30 THEN 1 END)::int AS recency_7_30,
                COUNT(CASE WHEN (month_end - last_order_date) > 30             THEN 1 END)::int AS recency_gt30
            FROM member_monthly_last
            GROUP BY month
        ),
        totals AS (
            SELECT COUNT(*)::int AS n FROM wh_customer
        )
        SELECT
            ROW_NUMBER() OVER (ORDER BY mo.month) AS id,
            mo.month,
            mo.order_count,
            mo.active_buyers,
            t.n AS total_customers,
            CASE WHEN t.n > 0
                 THEN ROUND(mo.active_buyers::numeric / t.n * 100, 3)
                 ELSE 0 END AS buyer_ratio,
            CASE WHEN COALESCE(r.prev_total, 0) > 0
                 THEN ROUND(r.retained_buyers::numeric / r.prev_total * 100, 1)
                 ELSE 0 END AS retention_rate,
            COALESCE(i.inactive_count, 0) AS inactive_count,
            COALESCE(nr.new_customers, 0)       AS new_customers,
            COALESCE(nr.returning_customers, 0) AS returning_customers,
            COALESCE(nr.new_revenue, 0)         AS new_revenue,
            COALESCE(nr.returning_revenue, 0)   AS returning_revenue,
            COALESCE(fs.freq_1_order, 0)        AS freq_1_order,
            COALESCE(fs.freq_2_3_orders, 0)     AS freq_2_3_orders,
            COALESCE(fs.freq_4_plus_orders, 0)  AS freq_4_plus_orders,
            COALESCE(rs.recency_lt7, 0)         AS recency_lt7,
            COALESCE(rs.recency_7_30, 0)        AS recency_7_30,
            COALESCE(rs.recency_gt30, 0)        AS recency_gt30
        FROM monthly_orders mo
        CROSS JOIN totals t
        LEFT JOIN retention r             ON r.month  = mo.month
        LEFT JOIN inactive  i             ON i.month  = mo.month
        LEFT JOIN monthly_new_returning nr ON nr.month = mo.month
        LEFT JOIN frequency_segments fs   ON fs.month = mo.month
        LEFT JOIN recency_segments   rs   ON rs.month = mo.month
        `;
        await this.pool.query(text);
        await this.pool.query(`CREATE UNIQUE INDEX ${this.tableName}_pk ON ${this.tableName}(id)`);
        await this.pool.query(`CREATE INDEX ${this.tableName}_month ON ${this.tableName}(month)`);
    }

    async sync() {
        const rs = await this.pool.query({
            text: `SELECT 1 FROM pg_matviews WHERE matviewname = $1`,
            values: [this.tableName],
        });
        if (rs.rows.length > 0) return;
        return this.init();
    }

    async write() {}

    async refresh() {
        const t0 = Date.now();
        try {
            await this.pool.query(`REFRESH MATERIALIZED VIEW CONCURRENTLY ${this.tableName}`);
            this.log.info({mv: this.tableName, ms: Date.now() - t0}, 'mv refreshed');
        } catch (e) {
            this.log.warn({mv: this.tableName, err: e.message}, 'concurrent refresh failed, fallback');
            await this.pool.query(`REFRESH MATERIALIZED VIEW ${this.tableName}`);
        }
    }

    permissions() {
        return { read: auth.VIEW.id };
    }
}

module.exports = BTDGTMonthly;
