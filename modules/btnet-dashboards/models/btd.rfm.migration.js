const { Model, DATATYPES } = require('template-core').models;
const auth = require('../auth');

/**
 * VIEW btd.rfm.migration — pairwise tháng (prev → curr) × segment transition × count.
 *
 * Self-join btd.rfm.monthly: mỗi KH có record ở tháng prev và tháng curr = prev+1.
 * Group theo (prev_month, prev_segment, curr_segment) → đếm KH.
 *
 * Dùng cho:
 *   - Ma trận dịch chuyển (prev_segment × curr_segment)
 *   - KPI Upgraded/Retained/Downgraded: so sánh prev_segment_order vs curr_segment_order
 *       - upgraded:  curr_order < prev_order (segment tốt hơn — vip=1 < at_risk=4)
 *       - retained:  curr_order = prev_order
 *       - downgraded: curr_order > prev_order
 *
 * Chỉ filter theo `curr_month` (`month`) — báo cáo nói "dịch chuyển tới tháng X".
 */
class BTDRfmMigration extends Model {
    constructor(db) {
        super('vw_btd_rfm_migration', {
            id:                 { pk: true, datatype: DATATYPES.INTEGER, label: 'ID' },
            month:              { datatype: DATATYPES.DATE, label: 'Tháng hiện tại (curr)' },
            prev_month:         { datatype: DATATYPES.DATE, label: 'Tháng trước (prev)' },
            owner:              { datatype: DATATYPES.INTEGER, label: 'Chủ hàng', relationship: { model: 'wh.storer' } },
            prev_segment_code:  { datatype: DATATYPES.STRING, label: 'Prev segment code' },
            prev_segment_name:  { datatype: DATATYPES.STRING, label: 'Prev segment' },
            prev_segment_order: { datatype: DATATYPES.INTEGER, label: 'Prev order' },
            curr_segment_code:  { datatype: DATATYPES.STRING, label: 'Curr segment code' },
            curr_segment_name:  { datatype: DATATYPES.STRING, label: 'Curr segment' },
            curr_segment_order: { datatype: DATATYPES.INTEGER, label: 'Curr order' },
            customer_count:     { datatype: DATATYPES.INTEGER, label: 'Số KH dịch chuyển' },
            movement:           { datatype: DATATYPES.STRING, label: 'upgraded | retained | downgraded' },
        }, db);
        this.name = 'btd.rfm.migration';
        this._depends_on = ['btd.rfm.monthly'];
    }

    async _drop() {}

    async search(domains, options) {
        const ignored = new Set(['product_category', 'group_id']);
        const filtered = (domains || []).filter(d => {
            if (!Array.isArray(d)) return true;
            const name = String(d[0]).replace('vw_btd_rfm_migration.', '');
            return !ignored.has(name);
        });
        return super.search(filtered, options);
    }

    async init() {
        const text = `DROP VIEW IF EXISTS ${this.tableName} CASCADE;
        CREATE VIEW ${this.tableName} AS
        SELECT
            ROW_NUMBER() OVER (ORDER BY curr.month, curr.owner, prev.segment_order, curr.segment_order)::int AS id,
            curr.month                               AS month,
            prev.month                               AS prev_month,
            curr.owner                               AS owner,
            prev.segment_code                        AS prev_segment_code,
            prev.segment_name                        AS prev_segment_name,
            prev.segment_order                       AS prev_segment_order,
            curr.segment_code                        AS curr_segment_code,
            curr.segment_name                        AS curr_segment_name,
            curr.segment_order                       AS curr_segment_order,
            COUNT(DISTINCT curr.customer)::int       AS customer_count,
            CASE
                WHEN curr.segment_order < prev.segment_order THEN 'upgraded'
                WHEN curr.segment_order = prev.segment_order THEN 'retained'
                ELSE 'downgraded'
            END                                       AS movement
        FROM vw_btd_rfm_monthly curr
        JOIN vw_btd_rfm_monthly prev
          ON prev.customer = curr.customer
         AND prev.owner IS NOT DISTINCT FROM curr.owner
         AND prev.month = (curr.month - INTERVAL '1 month')::date
        GROUP BY curr.month, prev.month, curr.owner,
                 prev.segment_code, prev.segment_name, prev.segment_order,
                 curr.segment_code, curr.segment_name, curr.segment_order
        `;
        return this.pool.query(text);
    }

    async sync() { return this.init(); }
    async write() {}
    permissions() { return { read: auth.VIEW.id }; }
}

module.exports = BTDRfmMigration;
