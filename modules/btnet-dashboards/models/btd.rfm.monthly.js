const { Model, DATATYPES } = require('template-core').models;
const auth = require('../auth');

/**
 * VIEW btd.rfm.monthly — per customer per month RFM snapshot, 12 tháng gần nhất.
 *
 * Mỗi (month_end × customer) → tính R/F/M từ mv_sale_gt_report với order_date <= month_end.
 * NTILE score 1-5 per-month → segment_code/segment_name.
 *
 * Scope: KH BTNET (4 nhóm primary) đã có ít nhất 1 order trước month_end.
 *
 * Dùng cho:
 *   - Area chart phân khúc theo tháng (GROUP BY month, segment_name)
 *   - Input cho btd.rfm.migration (self-join consecutive months)
 *
 * Lưu ý performance: O(months × customers × orders). Với BTNET ~1k KH × 12 tháng
 * khoảng 12k rows output. Nếu scale lớn hơn cần chuyển MV.
 */
class BTDRfmMonthly extends Model {
    constructor(db) {
        super('vw_btd_rfm_monthly', {
            id:            { pk: true, datatype: DATATYPES.INTEGER, label: 'ID' },
            month:         { datatype: DATATYPES.DATE, label: 'Tháng' },
            customer:      { datatype: DATATYPES.INTEGER, label: 'Khách hàng', relationship: { model: 'wh.customer' } },
            owner:         { datatype: DATATYPES.INTEGER, label: 'Chủ hàng', relationship: { model: 'wh.storer' } },
            recency_days:  { datatype: DATATYPES.INTEGER, label: 'R (ngày)' },
            frequency:     { datatype: DATATYPES.INTEGER, label: 'F (đơn)' },
            monetary:      { datatype: DATATYPES.DECIMAL, label: 'M (tiền)' },
            r_score:       { datatype: DATATYPES.INTEGER, label: 'R score' },
            f_score:       { datatype: DATATYPES.INTEGER, label: 'F score' },
            m_score:       { datatype: DATATYPES.INTEGER, label: 'M score' },
            segment_code:  { datatype: DATATYPES.STRING, label: 'Mã phân khúc' },
            segment_name:  { datatype: DATATYPES.STRING, label: 'Phân khúc' },
            segment_order: { datatype: DATATYPES.INTEGER, label: 'Thứ tự phân khúc' },
        }, db);
        this.name = 'btd.rfm.monthly';
        this._depends_on = ['sale.gt.report.mv'];
    }

    async _drop() {}

    async search(domains, options) {
        const ignored = new Set(['product_category', 'group_id']);
        const filtered = (domains || []).filter(d => {
            if (!Array.isArray(d)) return true;
            const name = String(d[0]).replace('vw_btd_rfm_monthly.', '');
            return !ignored.has(name);
        });
        return super.search(filtered, options);
    }

    async init() {
        const text = `DROP VIEW IF EXISTS ${this.tableName} CASCADE;
        CREATE VIEW ${this.tableName} AS
        WITH btnet_customers AS (
            SELECT DISTINCT cgm.customer
            FROM sale_customer_group_member cgm
            JOIN sale_customer_group g ON g.id = cgm.customer_group
            WHERE g.code IN ('BTNETKA','BTNETSIBUON','BTNETSHOP','BTNETMC')
        ),
        months AS (
            SELECT (DATE_TRUNC('month', CURRENT_DATE) - (n || ' months')::interval)::date AS month_start
            FROM generate_series(0, 11) AS n
        ),
        rfm_per_month AS (
            SELECT
                m.month_start AS month,
                gt.customer,
                gt.owner,
                ((m.month_start + INTERVAL '1 month - 1 day')::date -
                 MAX(gt.order_date AT TIME ZONE 'Asia/Ho_Chi_Minh')::date)::int AS recency_days,
                COUNT(DISTINCT gt.order_code)::int AS frequency,
                COALESCE(SUM(gt.price_discounted * gt.quantity * (1 + COALESCE(gt.vat,0)/100)), 0)::numeric AS monetary
            FROM months m
            CROSS JOIN btnet_customers bc
            JOIN mv_sale_gt_report gt
              ON gt.customer = bc.customer
             AND gt.order_date IS NOT NULL
             AND gt.order_date < (m.month_start + INTERVAL '1 month')
            GROUP BY m.month_start, gt.customer, gt.owner
        ),
        scored AS (
            SELECT
                month, customer, owner, recency_days, frequency, monetary,
                (6 - NTILE(5) OVER (PARTITION BY month, owner ORDER BY recency_days ASC))::int AS r_score,
                NTILE(5) OVER (PARTITION BY month, owner ORDER BY frequency ASC)::int          AS f_score,
                NTILE(5) OVER (PARTITION BY month, owner ORDER BY monetary ASC)::int           AS m_score
            FROM rfm_per_month
        )
        SELECT
            ROW_NUMBER() OVER (ORDER BY s.month, s.customer, s.owner)::int AS id,
            s.month,
            s.customer,
            s.owner,
            s.recency_days,
            s.frequency,
            s.monetary,
            s.r_score,
            s.f_score,
            s.m_score,
            CASE
                WHEN s.r_score >= 4 AND s.f_score >= 4 AND s.m_score >= 4 THEN 'vip'
                WHEN s.r_score >= 3 AND (s.f_score >= 3 OR s.m_score >= 3) THEN 'potential'
                WHEN s.f_score <= 2 AND s.r_score >= 4                     THEN 'new'
                ELSE 'at_risk'
            END AS segment_code,
            CASE
                WHEN s.r_score >= 4 AND s.f_score >= 4 AND s.m_score >= 4 THEN 'Khách VIP'
                WHEN s.r_score >= 3 AND (s.f_score >= 3 OR s.m_score >= 3) THEN 'Tiềm năng'
                WHEN s.f_score <= 2 AND s.r_score >= 4                     THEN 'Khách Mới'
                ELSE 'Rủi ro'
            END AS segment_name,
            CASE
                WHEN s.r_score >= 4 AND s.f_score >= 4 AND s.m_score >= 4 THEN 1
                WHEN s.r_score >= 3 AND (s.f_score >= 3 OR s.m_score >= 3) THEN 2
                WHEN s.f_score <= 2 AND s.r_score >= 4                     THEN 3
                ELSE 4
            END AS segment_order
        FROM scored s
        `;
        return this.pool.query(text);
    }

    async sync() { return this.init(); }
    async write() {}
    permissions() { return { read: auth.VIEW.id }; }
}

module.exports = BTDRfmMonthly;
