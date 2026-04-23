const { Model, DATATYPES } = require('template-core').models;
const auth = require('../auth');

/**
 * VIEW btd.dms.visits.monthly — 1 row / tháng. Agg dms_visits cho
 * dashboard "Viếng thăm BTNET". Là VIEW (realtime) — dữ liệu visit không lớn
 * nên không cần materialize.
 *
 * Phân loại mục đích visit:
 *   - visits_activation ("Visit Kích Hoạt"): visit tới KH chưa có order nào
 *     trước ngày visit (tính theo mv_sale_gt_report — KH BTNET all-channel).
 *   - visits_repurchase ("Visit Mua Lại"): visit tới KH đã có order trước đó.
 *
 * Phân loại KH theo số lần visit trong tháng: cust_1_visit … cust_5plus_visits.
 *
 * Ratio metrics tính sẵn trong VIEW (tránh script client-side):
 *   - avg_visits_per_customer = total_visits / customers_visited
 *   - visited_with_order_pct  = customers_with_order / customers_visited * 100
 *
 * Dashboard filter owner/customer/product_category KHÔNG áp dụng → search() drop.
 */
class BTDDMSVisitsMonthly extends Model {
    constructor(db) {
        super('vw_btd_dms_visits_monthly', {
            id:                       { pk: true, datatype: DATATYPES.INTEGER, label: 'ID' },
            month:                    { datatype: DATATYPES.DATE, label: 'Tháng' },
            total_visits:             { datatype: DATATYPES.INTEGER, label: 'Tổng số lượt visit' },
            customers_visited:        { datatype: DATATYPES.INTEGER, label: 'Số KH được visit' },
            customers_with_order:     { datatype: DATATYPES.INTEGER, label: 'Số KH visit có đơn' },
            visits_activation:        { datatype: DATATYPES.INTEGER, label: 'Visit Kích Hoạt' },
            visits_repurchase:        { datatype: DATATYPES.INTEGER, label: 'Visit Mua Lại' },
            cust_1_visit:             { datatype: DATATYPES.INTEGER, label: 'KH visit 1 lần' },
            cust_2_visits:            { datatype: DATATYPES.INTEGER, label: 'KH visit 2 lần' },
            cust_3_visits:            { datatype: DATATYPES.INTEGER, label: 'KH visit 3 lần' },
            cust_4_visits:            { datatype: DATATYPES.INTEGER, label: 'KH visit 4 lần' },
            cust_5plus_visits:        { datatype: DATATYPES.INTEGER, label: 'KH visit 5 lần trở lên' },
            avg_visits_per_customer:  { datatype: DATATYPES.DECIMAL, label: 'Visit TB / KH' },
            visited_with_order_pct:   { datatype: DATATYPES.DECIMAL, label: '% KH visit có đơn' },
        }, db);
        this.name = 'btd.dms.visits.monthly';
        this._depends_on = ['sale.gt.report.mv'];
    }

    async _drop() {}

    async search(domains, options) {
        const ignored = new Set(['owner', 'customer', 'product_category', 'group_id', 'group_code']);
        const filtered = (domains || []).filter(d => {
            if (!Array.isArray(d)) return true;
            const name = String(d[0]).replace('vw_btd_dms_visits_monthly.', '');
            return !ignored.has(name);
        });
        return super.search(filtered, options);
    }

    async init() {
        await this.pool.query(`DROP VIEW IF EXISTS ${this.tableName} CASCADE`);

        const check = await this.pool.query(
            "SELECT to_regclass('public.dms_visits') AS t"
        );
        const hasSource = !!(check.rows[0] && check.rows[0].t);
        if (!hasSource) {
            this.log.warn(
                { view: this.tableName },
                'btd.dms.visits.monthly — dms_visits not present, creating empty placeholder view'
            );
            await this.pool.query(`
                CREATE VIEW ${this.tableName} AS
                SELECT
                    NULL::int     AS id,
                    NULL::date    AS month,
                    NULL::int     AS total_visits,
                    NULL::int     AS customers_visited,
                    NULL::int     AS customers_with_order,
                    NULL::int     AS visits_activation,
                    NULL::int     AS visits_repurchase,
                    NULL::int     AS cust_1_visit,
                    NULL::int     AS cust_2_visits,
                    NULL::int     AS cust_3_visits,
                    NULL::int     AS cust_4_visits,
                    NULL::int     AS cust_5plus_visits,
                    NULL::numeric AS avg_visits_per_customer,
                    NULL::numeric AS visited_with_order_pct
                WHERE FALSE
            `);
            return;
        }

        const text = `CREATE VIEW ${this.tableName} AS
        WITH base AS (
            SELECT
                DATE_TRUNC('month', v.visit_date::date)::date AS month,
                v.visit_date::date                            AS visit_date,
                v.customer_code,
                v.id                                          AS visit_id
            FROM dms_visits v
            WHERE v.visit_date IS NOT NULL
              AND v.customer_code IS NOT NULL
        ),
        customer_first_order AS (
            SELECT
                c.code AS customer_code,
                MIN(gt.order_date AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS first_order_date
            FROM mv_sale_gt_report gt
            JOIN wh_customer c ON c.id = gt.customer
            WHERE gt.order_date IS NOT NULL
            GROUP BY c.code
        ),
        customer_monthly_orders AS (
            SELECT DISTINCT
                DATE_TRUNC('month', (gt.order_date AT TIME ZONE 'Asia/Ho_Chi_Minh')::date)::date AS month,
                c.code AS customer_code
            FROM mv_sale_gt_report gt
            JOIN wh_customer c ON c.id = gt.customer
            WHERE gt.order_date IS NOT NULL
        ),
        classified AS (
            SELECT
                b.month,
                b.customer_code,
                b.visit_id,
                CASE
                    WHEN fo.first_order_date IS NULL           THEN 'activation'
                    WHEN fo.first_order_date > b.visit_date    THEN 'activation'
                    ELSE 'repurchase'
                END AS purpose
            FROM base b
            LEFT JOIN customer_first_order fo ON fo.customer_code = b.customer_code
        ),
        customer_monthly_visits AS (
            SELECT
                cls.month,
                cls.customer_code,
                COUNT(*)::int AS n_visits,
                (cmo.customer_code IS NOT NULL) AS had_order
            FROM classified cls
            LEFT JOIN customer_monthly_orders cmo
                ON cmo.month = cls.month
               AND cmo.customer_code = cls.customer_code
            GROUP BY 1, 2, cmo.customer_code
        ),
        monthly_agg AS (
            SELECT
                month,
                COUNT(*)::int                                              AS total_visits,
                COUNT(DISTINCT customer_code)::int                         AS customers_visited,
                SUM(CASE WHEN purpose = 'activation' THEN 1 ELSE 0 END)::int AS visits_activation,
                SUM(CASE WHEN purpose = 'repurchase' THEN 1 ELSE 0 END)::int AS visits_repurchase
            FROM classified
            GROUP BY month
        ),
        bucket_agg AS (
            SELECT
                month,
                COUNT(CASE WHEN n_visits = 1           THEN 1 END)::int AS cust_1_visit,
                COUNT(CASE WHEN n_visits = 2           THEN 1 END)::int AS cust_2_visits,
                COUNT(CASE WHEN n_visits = 3           THEN 1 END)::int AS cust_3_visits,
                COUNT(CASE WHEN n_visits = 4           THEN 1 END)::int AS cust_4_visits,
                COUNT(CASE WHEN n_visits >= 5          THEN 1 END)::int AS cust_5plus_visits,
                COUNT(CASE WHEN had_order              THEN 1 END)::int AS customers_with_order
            FROM customer_monthly_visits
            GROUP BY month
        )
        SELECT
            ROW_NUMBER() OVER (ORDER BY m.month)                          AS id,
            m.month,
            m.total_visits,
            m.customers_visited,
            COALESCE(b.customers_with_order, 0)                            AS customers_with_order,
            m.visits_activation,
            m.visits_repurchase,
            COALESCE(b.cust_1_visit, 0)                                    AS cust_1_visit,
            COALESCE(b.cust_2_visits, 0)                                   AS cust_2_visits,
            COALESCE(b.cust_3_visits, 0)                                   AS cust_3_visits,
            COALESCE(b.cust_4_visits, 0)                                   AS cust_4_visits,
            COALESCE(b.cust_5plus_visits, 0)                               AS cust_5plus_visits,
            CASE WHEN m.customers_visited > 0
                 THEN ROUND(m.total_visits::numeric / m.customers_visited, 2)
                 ELSE 0::numeric END                                       AS avg_visits_per_customer,
            CASE WHEN m.customers_visited > 0
                 THEN ROUND(COALESCE(b.customers_with_order, 0)::numeric / m.customers_visited * 100, 2)
                 ELSE 0::numeric END                                       AS visited_with_order_pct
        FROM monthly_agg m
        LEFT JOIN bucket_agg b ON b.month = m.month
        `;
        await this.pool.query(text);
    }

    async sync() { return this.init(); }

    async write() {}

    permissions() {
        return { read: auth.VIEW.id };
    }
}

module.exports = BTDDMSVisitsMonthly;
