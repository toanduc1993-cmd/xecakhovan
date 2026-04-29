const { Model, DATATYPES } = require('template-core').models;
const { registerSubqueryTarget } = require('template-core/db/utils');
const auth = require('../auth');

// Cho phép IN_SUBQUERY xuống sale_customer_group_member.customer để filter group_id.
// Idempotent — đăng ký nhiều lần OK (Set.add).
registerSubqueryTarget('sale_customer_group_member', 'customer');

/**
 * View btd.dms.visits — 1 row / visit (lần viếng thăm DMS).
 * Join dms_visits ↔ wh_customer (qua customer_code) ↔ dms_employees (qua employee_id)
 * để báo cáo có thể filter theo wh_customer.id như các report khác.
 *
 * Timestamp: visit_date (TEXT YYYY-MM-DD trong dms_visits) cast sang DATE.
 * visit_at = check_in_timestamp (ms) → timestamptz khi có, fallback visit_date.
 *
 * Dashboard filter `owner` và `product_category` KHÔNG áp dụng cho visits
 * (visit không gắn với chủ hàng/nhóm hàng) → drop trong `search()` để tránh
 * lỗi "column does not exist".
 */
class BTDDMSVisits extends Model {
    constructor(db) {
        super('vw_btd_dms_visits', {
            id:                { pk: true, datatype: DATATYPES.INTEGER, label: 'ID' },
            dms_visit_id:      { datatype: DATATYPES.STRING, label: 'DMS Visit ID' },
            visit_date:        { datatype: DATATYPES.DATE, label: 'Ngày viếng thăm' },
            visit_at:          { datatype: DATATYPES.TIMESTAMPTZ, label: 'Thời điểm check-in' },
            duration_minutes:  { datatype: DATATYPES.DECIMAL, label: 'Thời lượng (phút)' },
            km_traveled:       { datatype: DATATYPES.DECIMAL, label: 'Quãng đường (km)' },
            distance_meters:   { datatype: DATATYPES.INTEGER, label: 'Khoảng cách GPS (m)' },
            has_order:         { datatype: DATATYPES.BOOLEAN, label: 'Có đặt hàng' },
            in_route:          { datatype: DATATYPES.BOOLEAN, label: 'Đúng tuyến' },
            checkout_valid:    { datatype: DATATYPES.BOOLEAN, label: 'Checkout hợp lệ' },
            customer:          { datatype: DATATYPES.INTEGER, label: 'Khách hàng', relationship: { model: 'wh.customer' } },
            customer_code:     { datatype: DATATYPES.STRING, label: 'Mã KH DMS' },
            customer_name:     { datatype: DATATYPES.TEXT, label: 'Tên KH DMS' },
            customer_type:     { datatype: DATATYPES.STRING, label: 'Loại KH' },
            customer_group:    { datatype: DATATYPES.STRING, label: 'Nhóm KH' },
            channel:           { datatype: DATATYPES.STRING, label: 'Kênh' },
            employee_id:       { datatype: DATATYPES.INTEGER, label: 'Nhân viên DMS' },
            employee_name:     { datatype: DATATYPES.TEXT, label: 'Tên nhân viên' },
            employee_code:     { datatype: DATATYPES.STRING, label: 'Mã nhân viên' },
        }, db);
        this.name = 'btd.dms.visits';
    }

    async _drop() {}

    async search(domains, options) {
        const ignored = new Set(['owner', 'product_category']);
        const out = [];
        for (const d of (domains || [])) {
            if (!Array.isArray(d)) { out.push(d); continue; }
            const name = String(d[0]).replace('vw_btd_dms_visits.', '');
            if (ignored.has(name)) continue;
            // group_id (canonical sale.customer.group) → customer IN (subquery).
            // Không alias customer_group vì view có cột customer_group khác (DMS group code, text).
            if (name === 'group_id') {
                const op = String(d[1]).toUpperCase();
                const val = d[2];
                let subFilter;
                if (op === 'IN' && Array.isArray(val)) {
                    subFilter = [['customer_group', 'IN', val]];
                } else if (op === '=') {
                    subFilter = [['customer_group', '=', val]];
                } else {
                    out.push(d); continue;
                }
                out.push(['customer', 'IN_SUBQUERY', {
                    table: 'sale_customer_group_member',
                    column: 'customer',
                    filter: subFilter,
                }]);
                continue;
            }
            out.push(d);
        }
        return super.search(out, options);
    }

    async init() {
        const check = await this.pool.query(
            "SELECT to_regclass('public.dms_visits') AS t"
        );
        const hasSource = !!(check.rows[0] && check.rows[0].t);
        if (!hasSource) {
            this.log.warn(
                { view: this.tableName },
                'btd.dms.visits — dms_visits table not present, creating empty placeholder view'
            );
            const emptyText = `DROP VIEW IF EXISTS ${this.tableName};
            CREATE VIEW ${this.tableName} AS
            SELECT
                NULL::int         AS id,
                NULL::varchar     AS dms_visit_id,
                NULL::date        AS visit_date,
                NULL::timestamptz AS visit_at,
                NULL::numeric     AS duration_minutes,
                NULL::numeric     AS km_traveled,
                NULL::int         AS distance_meters,
                NULL::boolean     AS has_order,
                NULL::boolean     AS in_route,
                NULL::boolean     AS checkout_valid,
                NULL::int         AS customer,
                NULL::varchar     AS customer_code,
                NULL::text        AS customer_name,
                NULL::varchar     AS customer_type,
                NULL::varchar     AS customer_group,
                NULL::varchar     AS channel,
                NULL::int         AS employee_id,
                NULL::text        AS employee_name,
                NULL::varchar     AS employee_code
            WHERE FALSE
            `;
            return this.pool.query(emptyText);
        }
        const text = `DROP VIEW IF EXISTS ${this.tableName};
        CREATE VIEW ${this.tableName} AS
        SELECT
            v.id                                         AS id,
            v.dms_visit_id                               AS dms_visit_id,
            v.visit_date::date                           AS visit_date,
            CASE
                WHEN v.check_in_timestamp IS NOT NULL
                    THEN to_timestamp(v.check_in_timestamp / 1000.0)
                ELSE v.visit_date::date::timestamptz
            END                                          AS visit_at,
            v.duration_minutes                           AS duration_minutes,
            v.km_traveled                                AS km_traveled,
            v.distance_meters                            AS distance_meters,
            v.has_order                                  AS has_order,
            v.in_route                                   AS in_route,
            v.checkout_valid                             AS checkout_valid,
            c.id                                         AS customer,
            v.customer_code                              AS customer_code,
            v.customer_name                              AS customer_name,
            v.customer_type                              AS customer_type,
            v.customer_group                             AS customer_group,
            v.channel                                    AS channel,
            v.employee_id                                AS employee_id,
            e.name                                       AS employee_name,
            e.code                                       AS employee_code
        FROM dms_visits v
        LEFT JOIN wh_customer c ON c.code = v.customer_code
        LEFT JOIN dms_employees e ON e.id = v.employee_id
        `;
        return this.pool.query(text);
    }

    async sync() { return this.init(); }

    async write() {}

    permissions() {
        return { read: auth.VIEW.id };
    }
}

module.exports = BTDDMSVisits;
