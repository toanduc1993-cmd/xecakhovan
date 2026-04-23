const { Model, DATATYPES } = require('template-core').models;
const auth = require('../auth');

/**
 * View btd.target.monthly — 1 row / tháng.
 *
 * Gộp chỉ tiêu (bt_target) với doanh số thực đạt (vw_sale_gt_report) theo tháng.
 * Tháng = DATE_TRUNC('month', ...) ở TZ Asia/Ho_Chi_Minh.
 * target_amount: tính theo tỉ lệ số ngày overlap giữa khoảng bt_target và tháng
 *   (để handle trường hợp chỉ tiêu kéo dài nhiều tháng). Nếu chỉ tiêu chỉ 1 tháng
 *   thì tháng đó lĩnh đủ số amount.
 *
 * Filter owner/customer/product_category:
 *   - bt_target không có owner/customer/product_category → target_amount luôn là tổng BTNET.
 *   - actual_revenue tính lại động từ mv_sale_gt_report khi có filter (override search()),
 *     nên combo chart phản ánh đúng doanh thu của chủ hàng đã chọn.
 */
class BTDTargetMonthly extends Model {
    constructor(db) {
        super('mv_btd_target_monthly', {
            id:              { pk: true, datatype: DATATYPES.INTEGER, label: 'ID' },
            month:           { datatype: DATATYPES.DATE, label: 'Tháng' },
            target_amount:   { datatype: DATATYPES.DECIMAL, label: 'Chỉ tiêu' },
            actual_revenue:  { datatype: DATATYPES.DECIMAL, label: 'Doanh thu' },
            completion_pct:  { datatype: DATATYPES.DECIMAL, label: '% Hoàn thành' },
        }, db);
        this.name = 'btd.target.monthly';
    }

    async _drop() {}

    async search(domains, options) {
        const scoped = { owner: null, customer: null, product_category: null };
        const passthrough = [];
        for (const d of (domains || [])) {
            if (!Array.isArray(d)) { passthrough.push(d); continue; }
            const name = String(d[0]).replace('mv_btd_target_monthly.', '');
            if (scoped.hasOwnProperty(name) && d[1] === '=' && d[2] != null) {
                scoped[name] = d[2];
            } else {
                passthrough.push(d);
            }
        }
        const hasScope = Object.values(scoped).some(v => v != null);
        if (!hasScope) {
            return super.search(passthrough, options);
        }
        return this._scopedSearch(passthrough, options, scoped);
    }

    async _scopedSearch(passthrough, options, scope) {
        const params = [];
        const gtWhere = [`gt.order_date IS NOT NULL`];
        if (scope.owner != null) {
            params.push(scope.owner);
            gtWhere.push(`gt.owner = $${params.length}`);
        }
        if (scope.customer != null) {
            params.push(scope.customer);
            gtWhere.push(`gt.customer = $${params.length}`);
        }
        if (scope.product_category != null) {
            params.push(scope.product_category);
            gtWhere.push(`gt.product_category = $${params.length}`);
        }
        const monthClauses = [];
        for (const d of passthrough) {
            if (!Array.isArray(d)) continue;
            const name = String(d[0]).replace('mv_btd_target_monthly.', '');
            if (name !== 'month') continue;
            if (d[1] === '>=') { params.push(d[2]); monthClauses.push(`m.month >= $${params.length}`); }
            else if (d[1] === '<=') { params.push(d[2]); monthClauses.push(`m.month <= $${params.length}`); }
            else if (d[1] === '=')  { params.push(d[2]); monthClauses.push(`m.month = $${params.length}`); }
        }
        const monthWhere = monthClauses.length ? `WHERE ${monthClauses.join(' AND ')}` : '';
        const sql = `
            WITH months AS (
                SELECT month, target_amount FROM mv_btd_target_monthly m ${monthWhere}
            ),
            actual AS (
                SELECT DATE_TRUNC('month', gt.order_date AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS month,
                       COALESCE(SUM(
                           gt.price_discounted * gt.quantity * (1 + COALESCE(gt.vat,0) / 100)
                       ), 0)::numeric AS actual_revenue
                FROM mv_sale_gt_report gt
                WHERE ${gtWhere.join(' AND ')}
                GROUP BY 1
            )
            SELECT
                ROW_NUMBER() OVER (ORDER BY m.month) AS id,
                m.month,
                m.target_amount,
                COALESCE(a.actual_revenue, 0)::numeric AS actual_revenue,
                CASE WHEN COALESCE(m.target_amount, 0) > 0
                     THEN ROUND(COALESCE(a.actual_revenue, 0) / m.target_amount * 100, 2)
                     ELSE 0 END AS completion_pct
            FROM months m
            LEFT JOIN actual a ON a.month = m.month
            ORDER BY m.month
        `;
        const rs = await this.pool.query({ text: sql, values: params });
        return rs.rows;
    }

    async init() {
        await this.pool.query(`DROP MATERIALIZED VIEW IF EXISTS ${this.tableName} CASCADE`);
        await this.pool.query(`DROP VIEW IF EXISTS ${this.tableName} CASCADE`);
        const text = `CREATE MATERIALIZED VIEW ${this.tableName} AS
        WITH
        target_bounds AS (
            SELECT MIN(DATE_TRUNC('month', from_date AT TIME ZONE 'Asia/Ho_Chi_Minh')) AS start_m,
                   MAX(DATE_TRUNC('month', to_date   AT TIME ZONE 'Asia/Ho_Chi_Minh')) AS end_m
            FROM bt_target
        ),
        actual_bounds AS (
            SELECT MIN(DATE_TRUNC('month', gt.order_date AT TIME ZONE 'Asia/Ho_Chi_Minh')) AS start_m,
                   MAX(DATE_TRUNC('month', gt.order_date AT TIME ZONE 'Asia/Ho_Chi_Minh')) AS end_m
            FROM mv_sale_gt_report gt
            WHERE gt.order_date IS NOT NULL
        ),
        bounds AS (
            SELECT
                LEAST(
                    COALESCE((SELECT start_m FROM target_bounds), (SELECT start_m FROM actual_bounds), DATE_TRUNC('month', NOW())),
                    COALESCE((SELECT start_m FROM actual_bounds), (SELECT start_m FROM target_bounds), DATE_TRUNC('month', NOW()))
                ) AS start_m,
                GREATEST(
                    COALESCE((SELECT end_m FROM target_bounds), (SELECT end_m FROM actual_bounds), DATE_TRUNC('month', NOW())),
                    COALESCE((SELECT end_m FROM actual_bounds), (SELECT end_m FROM target_bounds), DATE_TRUNC('month', NOW()))
                ) AS end_m
        ),
        months AS (
            SELECT m::date AS month
            FROM bounds b,
            LATERAL generate_series(b.start_m, b.end_m, INTERVAL '1 month') AS m
        ),
        target_per_month AS (
            SELECT
                m.month,
                COALESCE(SUM(
                    t.amount::numeric
                    * GREATEST(0,
                        LEAST(
                            EXTRACT(EPOCH FROM (m.month + INTERVAL '1 month'))
                            - EXTRACT(EPOCH FROM m.month),
                            EXTRACT(EPOCH FROM (t.to_date + INTERVAL '1 day'))
                            - EXTRACT(EPOCH FROM m.month)
                        )
                        - GREATEST(0,
                            EXTRACT(EPOCH FROM t.from_date)
                            - EXTRACT(EPOCH FROM m.month)
                        )
                    )
                    /
                    NULLIF(
                        EXTRACT(EPOCH FROM (t.to_date + INTERVAL '1 day'))
                        - EXTRACT(EPOCH FROM t.from_date),
                        0
                    )
                ), 0)::numeric AS target_amount
            FROM months m
            LEFT JOIN bt_target t
                ON t.from_date < (m.month + INTERVAL '1 month')
               AND t.to_date   >= m.month
            GROUP BY m.month
        ),
        actual_per_month AS (
            SELECT
                DATE_TRUNC('month', gt.order_date AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS month,
                COALESCE(SUM(
                    gt.price_discounted * gt.quantity * (1 + COALESCE(gt.vat, 0) / 100)
                ), 0)::numeric AS actual_revenue
            FROM mv_sale_gt_report gt
            WHERE gt.order_date IS NOT NULL
            GROUP BY 1
        )
        SELECT
            ROW_NUMBER() OVER (ORDER BY m.month) AS id,
            m.month,
            COALESCE(tm.target_amount, 0)::numeric  AS target_amount,
            COALESCE(am.actual_revenue, 0)::numeric AS actual_revenue,
            CASE
                WHEN COALESCE(tm.target_amount, 0) > 0
                    THEN ROUND(COALESCE(am.actual_revenue, 0) / tm.target_amount * 100, 2)
                ELSE 0
            END AS completion_pct
        FROM months m
        LEFT JOIN target_per_month tm ON tm.month = m.month
        LEFT JOIN actual_per_month am ON am.month = m.month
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

module.exports = BTDTargetMonthly;
