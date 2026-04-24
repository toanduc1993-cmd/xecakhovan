const { Model, DATATYPES } = require('template-core').models;
const auth = require('../auth');

/**
 * VIEW btd.rfm.customer — 1 row / customer BTNET với RFM score + segment.
 *
 * Nguồn: mv_sale_gt_report (order lines) + sale_customer_group_member (scope 4 nhóm BTNET).
 *
 * Metrics (period: toàn bộ lịch sử, không filter theo date range — RFM cần history đầy đủ):
 *   - recency_days: số ngày từ order gần nhất đến hiện tại.
 *   - frequency:   COUNT DISTINCT order_code.
 *   - monetary:    SUM(value_discounted * (1 + vat/100)).
 *
 * Score 1-5 theo NTILE:
 *   - r_score = 5 nếu recency_days thấp nhất (mua gần đây).
 *   - f_score = 5 nếu frequency cao nhất.
 *   - m_score = 5 nếu monetary cao nhất.
 *
 * Segment (rule đơn giản, có thể tinh chỉnh):
 *   - vip       : r_score>=4 AND f_score>=4 AND m_score>=4
 *   - potential : r_score>=3 AND (f_score>=3 OR m_score>=3)
 *   - new       : f_score<=2 AND r_score>=4 (khách mua gần, ít đơn)
 *   - at_risk   : còn lại (recency kém hoặc F/M thấp)
 *
 * Dashboard filters owner/product_category KHÔNG áp dụng → search() drop.
 */
class BTDRfmCustomer extends Model {
    constructor(db) {
        super('vw_btd_rfm_customer', {
            id:              { pk: true, datatype: DATATYPES.INTEGER, label: 'ID' },
            customer:        { datatype: DATATYPES.INTEGER, label: 'Khách hàng', relationship: { model: 'wh.customer' } },
            customer_name:   { datatype: DATATYPES.TEXT, label: 'Tên KH' },
            owner:           { datatype: DATATYPES.INTEGER, label: 'Chủ hàng', relationship: { model: 'wh.storer' } },
            last_order_date: { datatype: DATATYPES.DATE, label: 'Ngày đơn cuối' },
            recency_days:    { datatype: DATATYPES.INTEGER, label: 'Recency (ngày)' },
            frequency:       { datatype: DATATYPES.INTEGER, label: 'Frequency (số đơn)' },
            monetary:        { datatype: DATATYPES.DECIMAL, label: 'Monetary (tiền)' },
            r_score:         { datatype: DATATYPES.INTEGER, label: 'R score (1-5)' },
            f_score:         { datatype: DATATYPES.INTEGER, label: 'F score (1-5)' },
            m_score:         { datatype: DATATYPES.INTEGER, label: 'M score (1-5)' },
            segment_code:    { datatype: DATATYPES.STRING, label: 'Mã phân khúc' },
            segment_name:    { datatype: DATATYPES.STRING, label: 'Phân khúc' },
            segment_order:   { datatype: DATATYPES.INTEGER, label: 'Thứ tự phân khúc' },
        }, db);
        this.name = 'btd.rfm.customer';
        this._depends_on = ['sale.gt.report.mv'];
    }

    async _drop() {}

    async search(domains, options) {
        const ignored = new Set(['product_category', 'group_id']);
        const filtered = (domains || []).filter(d => {
            if (!Array.isArray(d)) return true;
            const name = String(d[0]).replace('vw_btd_rfm_customer.', '');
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
        rfm_raw AS (
            SELECT
                gt.customer,
                gt.owner,
                (CURRENT_DATE - MAX(gt.order_date AT TIME ZONE 'Asia/Ho_Chi_Minh')::date)::int AS recency_days,
                MAX(gt.order_date AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS last_order_date,
                COUNT(DISTINCT gt.order_code)::int AS frequency,
                COALESCE(SUM(gt.price_discounted * gt.quantity * (1 + COALESCE(gt.vat,0) / 100)), 0)::numeric AS monetary
            FROM mv_sale_gt_report gt
            JOIN btnet_customers bc ON bc.customer = gt.customer
            WHERE gt.order_date IS NOT NULL
              AND gt.customer IS NOT NULL
            GROUP BY gt.customer, gt.owner
        ),
        scored AS (
            SELECT
                customer,
                owner,
                recency_days,
                last_order_date,
                frequency,
                monetary,
                (6 - NTILE(5) OVER (PARTITION BY owner ORDER BY recency_days ASC))::int AS r_score,
                NTILE(5) OVER (PARTITION BY owner ORDER BY frequency ASC)::int          AS f_score,
                NTILE(5) OVER (PARTITION BY owner ORDER BY monetary ASC)::int           AS m_score
            FROM rfm_raw
        )
        SELECT
            ROW_NUMBER() OVER (ORDER BY s.customer, s.owner)::int AS id,
            s.customer,
            c.name AS customer_name,
            s.owner,
            s.last_order_date,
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
        LEFT JOIN wh_customer c ON c.id = s.customer
        `;
        return this.pool.query(text);
    }

    async sync() { return this.init(); }

    async write() {}

    permissions() {
        return { read: auth.VIEW.id };
    }
}

module.exports = BTDRfmCustomer;
