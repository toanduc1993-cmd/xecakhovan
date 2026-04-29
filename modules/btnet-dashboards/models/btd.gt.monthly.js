const { Model, DATATYPES } = require('template-core').models;
const auth = require('../auth');

/**
 * View btd.gt.monthly — 1 row / (tháng × customer_group).
 *
 * Expose customer_group (qua JOIN sale_customer_group_member) để dashboard/rp.basic
 * filter theo nhóm KH. Lưu ý: 1 KH có thể thuộc nhiều nhóm → khi truy vấn không
 * filter customer_group, doanh thu/số đơn sẽ bị đếm trùng theo số nhóm KH đó
 * thuộc. Consumer phải filter customer_group (single hoặc IN) để tránh double-count.
 *
 * Metrics (tính cho KH thuộc nhóm đó):
 *   - active_buyers    : COUNT(DISTINCT customer) mua trong tháng
 *   - order_count      : COUNT(DISTINCT order_code) tháng
 *   - total_customers  : tổng số thành viên của nhóm
 *   - buyer_ratio      : active_buyers / total_customers (%)
 *   - retention_rate   : % KH mua tháng trước quay lại mua tháng này
 *   - inactive_count   : KH của nhóm không có đơn trong 2 tháng gần nhất
 *
 * Dashboard filter owner/customer/product_category KHÔNG áp dụng → `search()` drop.
 */
class BTDGTMonthly extends Model {
    constructor(db) {
        super('mv_btd_gt_monthly', {
            id:                  { pk: true, datatype: DATATYPES.INTEGER, label: 'ID' },
            month:               { datatype: DATATYPES.DATE, label: 'Tháng' },
            customer_group:      { datatype: DATATYPES.INTEGER, label: 'Nhóm KH', relationship: { model: 'sale.customer.group' } },
            owner:               { datatype: DATATYPES.INTEGER, label: 'Chủ hàng', relationship: { model: 'wh.storer' } },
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
            freq_1:              { datatype: DATATYPES.INTEGER, label: 'Mua 1 lần' },
            freq_2:              { datatype: DATATYPES.INTEGER, label: 'Mua 2 lần' },
            freq_3:              { datatype: DATATYPES.INTEGER, label: 'Mua 3 lần' },
            freq_4:              { datatype: DATATYPES.INTEGER, label: 'Mua 4 lần' },
            freq_5plus:          { datatype: DATATYPES.INTEGER, label: 'Mua 5+ lần' },
            recency_lt7:         { datatype: DATATYPES.INTEGER, label: 'Recency < 7 ngày' },
            recency_7_30:        { datatype: DATATYPES.INTEGER, label: 'Recency 7-30 ngày' },
            recency_gt30:        { datatype: DATATYPES.INTEGER, label: 'Recency > 30 ngày' },
        }, db);
        this.name = 'btd.gt.monthly';
        this._depends_on = ['sale.gt.report.mv'];
    }

    async _drop() {}

    async search(domains, options) {
        const ignored = new Set(['customer', 'product_category']);
        const list = domains || [];
        // Nếu có group_id (filter dashboard) thì override customer_group scope của rp.basic
        // — vì 2 filter là 2 axis (region vs segment), không AND được mà không recompute.
        const hasGroupId = list.some(d => Array.isArray(d) &&
            String(d[0]).replace('mv_btd_gt_monthly.', '') === 'group_id');
        const aliased = list
            .filter(d => {
                if (!Array.isArray(d)) return true;
                const key = String(d[0]).replace('mv_btd_gt_monthly.', '');
                if (ignored.has(key)) return false;
                if (hasGroupId && key === 'customer_group') return false;
                return true;
            })
            .map(d => {
                if (!Array.isArray(d)) return d;
                const key = String(d[0]).replace('mv_btd_gt_monthly.', '');
                return key === 'group_id' ? ['customer_group', d[1], d[2]] : d;
            });
        return super.search(aliased, options);
    }

    async init() {
        await this.pool.query(`DROP MATERIALIZED VIEW IF EXISTS ${this.tableName} CASCADE`);
        await this.pool.query(`DROP VIEW IF EXISTS ${this.tableName} CASCADE`);
        const text = `CREATE MATERIALIZED VIEW ${this.tableName} AS
        WITH
        gt_with_group AS (
            SELECT
                DATE_TRUNC('month', gt.order_date AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS month,
                gm.customer_group,
                gt.owner,
                gt.customer,
                gt.order_code,
                gt.order_date,
                gt.quantity,
                gt.price_discounted,
                gt.vat
            FROM mv_sale_gt_report gt
            JOIN sale_customer_group_member gm ON gm.customer = gt.customer
            WHERE gt.order_date IS NOT NULL AND gt.customer IS NOT NULL
        ),
        monthly_buyers AS (
            SELECT month, customer_group, owner, customer
            FROM gt_with_group
            GROUP BY 1, 2, 3, 4
        ),
        monthly_orders AS (
            SELECT
                month, customer_group, owner,
                COUNT(DISTINCT order_code)::int AS order_count,
                COUNT(DISTINCT customer)::int   AS active_buyers
            FROM gt_with_group
            GROUP BY 1, 2, 3
        ),
        retention AS (
            SELECT
                curr.month,
                curr.customer_group,
                curr.owner,
                COUNT(DISTINCT prev.customer)::int AS prev_total,
                COUNT(DISTINCT CASE WHEN cu.customer IS NOT NULL THEN prev.customer END)::int AS retained_buyers
            FROM monthly_buyers curr
            LEFT JOIN monthly_buyers prev
                ON prev.month = (curr.month - INTERVAL '1 month')::date
               AND prev.customer_group = curr.customer_group
               AND prev.owner IS NOT DISTINCT FROM curr.owner
            LEFT JOIN monthly_buyers cu
                ON cu.month = curr.month
               AND cu.customer_group = curr.customer_group
               AND cu.owner IS NOT DISTINCT FROM curr.owner
               AND cu.customer = prev.customer
            GROUP BY curr.month, curr.customer_group, curr.owner
        ),
        owner_group_customers AS (
            SELECT customer_group, owner, COUNT(DISTINCT customer)::int AS n
            FROM gt_with_group
            GROUP BY 1, 2
        ),
        inactive AS (
            SELECT
                mo.month,
                mo.customer_group,
                mo.owner,
                COALESCE(gt.n, 0) - COUNT(DISTINCT mb.customer)::int AS inactive_count
            FROM monthly_orders mo
            LEFT JOIN owner_group_customers gt
                ON gt.customer_group = mo.customer_group
               AND gt.owner IS NOT DISTINCT FROM mo.owner
            LEFT JOIN monthly_buyers mb
                ON mb.customer_group = mo.customer_group
               AND mb.owner IS NOT DISTINCT FROM mo.owner
               AND mb.month >= (mo.month - INTERVAL '2 months')::date
               AND mb.month <= mo.month
            GROUP BY mo.month, mo.customer_group, mo.owner, gt.n
        ),
        first_orders AS (
            SELECT gm.customer_group, gt.owner, gt.customer, MIN(gt.order_date) AS first_order_at
            FROM mv_sale_gt_report gt
            JOIN sale_customer_group_member gm ON gm.customer = gt.customer
            WHERE gt.customer IS NOT NULL AND gt.order_date IS NOT NULL
            GROUP BY gm.customer_group, gt.owner, gt.customer
        ),
        monthly_new_returning AS (
            SELECT
                g.month,
                g.customer_group,
                g.owner,
                COUNT(DISTINCT CASE
                    WHEN DATE_TRUNC('month', fo.first_order_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = g.month
                    THEN g.customer END)::int AS new_customers,
                COUNT(DISTINCT CASE
                    WHEN DATE_TRUNC('month', fo.first_order_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date < g.month
                    THEN g.customer END)::int AS returning_customers,
                COALESCE(SUM(CASE
                    WHEN DATE_TRUNC('month', fo.first_order_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = g.month
                    THEN g.quantity * g.price_discounted * (1 + COALESCE(g.vat,0) / 100)
                    ELSE 0 END), 0)::numeric AS new_revenue,
                COALESCE(SUM(CASE
                    WHEN DATE_TRUNC('month', fo.first_order_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date < g.month
                    THEN g.quantity * g.price_discounted * (1 + COALESCE(g.vat,0) / 100)
                    ELSE 0 END), 0)::numeric AS returning_revenue
            FROM gt_with_group g
            JOIN first_orders fo
                ON fo.customer = g.customer
               AND fo.customer_group = g.customer_group
               AND fo.owner IS NOT DISTINCT FROM g.owner
            GROUP BY g.month, g.customer_group, g.owner
        ),
        monthly_counts AS (
            SELECT month, customer_group, owner, customer,
                   COUNT(DISTINCT order_code)::int AS n_orders
            FROM gt_with_group
            GROUP BY 1, 2, 3, 4
        ),
        frequency_segments AS (
            SELECT
                month, customer_group, owner,
                COUNT(CASE WHEN n_orders = 1           THEN 1 END)::int AS freq_1_order,
                COUNT(CASE WHEN n_orders BETWEEN 2 AND 3 THEN 1 END)::int AS freq_2_3_orders,
                COUNT(CASE WHEN n_orders >= 4          THEN 1 END)::int AS freq_4_plus_orders,
                COUNT(CASE WHEN n_orders = 1           THEN 1 END)::int AS freq_1,
                COUNT(CASE WHEN n_orders = 2           THEN 1 END)::int AS freq_2,
                COUNT(CASE WHEN n_orders = 3           THEN 1 END)::int AS freq_3,
                COUNT(CASE WHEN n_orders = 4           THEN 1 END)::int AS freq_4,
                COUNT(CASE WHEN n_orders >= 5          THEN 1 END)::int AS freq_5plus
            FROM monthly_counts
            GROUP BY month, customer_group, owner
        ),
        member_monthly_last AS (
            SELECT
                month,
                customer_group,
                owner,
                (month + INTERVAL '1 month - 1 day')::date AS month_end,
                customer,
                MAX(order_date)::date AS last_order_date
            FROM gt_with_group
            GROUP BY 1, 2, 3, 4, 5
        ),
        recency_segments AS (
            SELECT
                month, customer_group, owner,
                COUNT(CASE WHEN (month_end - last_order_date) < 7              THEN 1 END)::int AS recency_lt7,
                COUNT(CASE WHEN (month_end - last_order_date) BETWEEN 7 AND 30 THEN 1 END)::int AS recency_7_30,
                COUNT(CASE WHEN (month_end - last_order_date) > 30             THEN 1 END)::int AS recency_gt30
            FROM member_monthly_last
            GROUP BY month, customer_group, owner
        )
        SELECT
            ROW_NUMBER() OVER (ORDER BY mo.month, mo.customer_group, mo.owner) AS id,
            mo.month,
            mo.customer_group,
            mo.owner,
            mo.order_count,
            mo.active_buyers,
            COALESCE(gtot.n, 0) AS total_customers,
            CASE WHEN COALESCE(gtot.n, 0) > 0
                 THEN ROUND(mo.active_buyers::numeric / gtot.n * 100, 3)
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
            COALESCE(fs.freq_1, 0)              AS freq_1,
            COALESCE(fs.freq_2, 0)              AS freq_2,
            COALESCE(fs.freq_3, 0)              AS freq_3,
            COALESCE(fs.freq_4, 0)              AS freq_4,
            COALESCE(fs.freq_5plus, 0)          AS freq_5plus,
            COALESCE(rs.recency_lt7, 0)         AS recency_lt7,
            COALESCE(rs.recency_7_30, 0)        AS recency_7_30,
            COALESCE(rs.recency_gt30, 0)        AS recency_gt30
        FROM monthly_orders mo
        LEFT JOIN owner_group_customers gtot
            ON gtot.customer_group = mo.customer_group
           AND gtot.owner IS NOT DISTINCT FROM mo.owner
        LEFT JOIN retention r
            ON r.month = mo.month
           AND r.customer_group = mo.customer_group
           AND r.owner IS NOT DISTINCT FROM mo.owner
        LEFT JOIN inactive i
            ON i.month = mo.month
           AND i.customer_group = mo.customer_group
           AND i.owner IS NOT DISTINCT FROM mo.owner
        LEFT JOIN monthly_new_returning nr
            ON nr.month = mo.month
           AND nr.customer_group = mo.customer_group
           AND nr.owner IS NOT DISTINCT FROM mo.owner
        LEFT JOIN frequency_segments fs
            ON fs.month = mo.month
           AND fs.customer_group = mo.customer_group
           AND fs.owner IS NOT DISTINCT FROM mo.owner
        LEFT JOIN recency_segments rs
            ON rs.month = mo.month
           AND rs.customer_group = mo.customer_group
           AND rs.owner IS NOT DISTINCT FROM mo.owner
        `;
        await this.pool.query(text);
        await this.pool.query(`CREATE UNIQUE INDEX ${this.tableName}_pk ON ${this.tableName}(id)`);
        await this.pool.query(`CREATE INDEX ${this.tableName}_month ON ${this.tableName}(month)`);
        await this.pool.query(`CREATE INDEX ${this.tableName}_customer_group ON ${this.tableName}(customer_group)`);
        await this.pool.query(`CREATE INDEX ${this.tableName}_owner ON ${this.tableName}(owner)`);
    }

    async sync() {
        const rs = await this.pool.query({
            text: `SELECT 1 FROM pg_matviews WHERE matviewname = $1`,
            values: [this.tableName],
        });
        if (rs.rows.length === 0) return this.init();
        // Check schema drift: nếu thiếu cột mới thì rebuild MV.
        const cols = await this.pool.query({
            text: `SELECT column_name FROM information_schema.columns WHERE table_name = $1`,
            values: [this.tableName],
        });
        const have = new Set(cols.rows.map(r => r.column_name));
        const required = ['freq_1', 'freq_2', 'freq_3', 'freq_4', 'freq_5plus', 'owner'];
        if (required.some(c => !have.has(c))) {
            this.log.info({ mv: this.tableName }, 'schema drift detected, rebuilding MV');
            return this.init();
        }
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
