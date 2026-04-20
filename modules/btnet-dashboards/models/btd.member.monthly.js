const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');

/**
 * View elementary: 1 row / (month × owner × customer × group).
 * Không GROUP BY ở view — aggregation do rp.basic.groupby + COUNT(DISTINCT customer) xử lý.
 * Filter nhóm BTNET (group_code IN) do rp.basic.domains quản lý, không hardcode trong SQL.
 */
class BTDMemberMonthly extends Model {
    constructor(db){
        super("vw_btd_member_monthly", {
            id:          {pk: true, datatype: DATATYPES.INTEGER, label: 'ID'},
            month:       {datatype: DATATYPES.DATE, label: 'Tháng'},
            owner:       {datatype: DATATYPES.INTEGER, label: 'Chủ hàng', relationship: {model: 'wh.storer'}},
            customer:    {datatype: DATATYPES.INTEGER, label: 'Khách hàng', relationship: {model: 'wh.customer'}},
            group_id:    {datatype: DATATYPES.INTEGER, label: 'Nhóm ID', relationship: {model: 'sale.customer.group'}},
            group_code:  {datatype: DATATYPES.STRING, label: 'Nhóm code'},
            group_name:  {datatype: DATATYPES.STRING, label: 'Nhóm'},
            is_new:      {datatype: DATATYPES.INTEGER, label: 'Là member mới'},
            is_existing: {datatype: DATATYPES.INTEGER, label: 'Là member cũ'},
            is_primary:  {datatype: DATATYPES.INTEGER, label: 'Là nhóm chính'},
            all_group_ids: {datatype: DATATYPES.ARRAY_INT, label: 'Tất cả nhóm KH'},
            new_members: {
                datatype: DATATYPES.INTEGER, label: 'Số member mới', computed: true,
                sql: "COUNT(DISTINCT CASE WHEN vw_btd_member_monthly.is_new = 1 THEN vw_btd_member_monthly.customer END)",
            },
            existing_members: {
                datatype: DATATYPES.INTEGER, label: 'Số member cũ', computed: true,
                sql: "COUNT(DISTINCT CASE WHEN vw_btd_member_monthly.is_existing = 1 THEN vw_btd_member_monthly.customer END)",
            },
            member_count: {
                datatype: DATATYPES.INTEGER, label: 'Số thành viên', computed: true,
                sql: "COUNT(DISTINCT vw_btd_member_monthly.customer)",
            },
        }, db);
        this.name = "btd.member.monthly";
    }

    /**
     * Khi user chọn nhóm X (group_id = X), chuyển sang all_group_ids && [X].
     * Giữ nguyên group_code IN BTNET_CODES để không mất phân nhóm trên biểu đồ.
     */
    async search(domains, options) {
        const groupDomain = (domains || []).find(
            d => Array.isArray(d) && d[0] === 'group_id' && d[1] === '='
        );
        if (!groupDomain) return super.search(domains, options);

        const processed = domains
            .filter(d => !(Array.isArray(d) && d[0] === 'group_id'))
            .concat([['all_group_ids', '&&', [groupDomain[2]]]]);
        return super.search(processed, options);
    }

    async _drop(){}

    async init(){
        const text = `DROP VIEW IF EXISTS ${this.tableName};
        CREATE VIEW ${this.tableName} AS
        WITH customer_owner AS (
            SELECT DISTINCT customer, owner
            FROM sale_order
            WHERE status <> 1 AND status <> 90
        ),
        months AS (
            SELECT generate_series(
                DATE_TRUNC('month', COALESCE((SELECT MIN(created_at) FROM wh_customer), now() - INTERVAL '2 years')),
                DATE_TRUNC('month', now()),
                INTERVAL '1 month'
            )::DATE AS month
        ),
        customer_group_ranked AS (
            SELECT
                mem.customer,
                mem.customer_group,
                g.id   AS group_id,
                g.code AS group_code,
                g.name AS group_name,
                ROW_NUMBER() OVER (
                    PARTITION BY mem.customer
                    ORDER BY CASE g.code
                        WHEN 'KA'     THEN 1
                        WHEN 'SILON'  THEN 2
                        WHEN 'SHOP'   THEN 3
                        WHEN 'CANHAN' THEN 4
                        ELSE 99
                    END, g.id
                ) AS rn
            FROM sale_customer_group_member mem
            JOIN sale_customer_group g ON g.id = mem.customer_group
        )
        SELECT
            ROW_NUMBER() OVER (ORDER BY m.month, co.owner, c.id, cg.group_id) AS id,
            m.month,
            co.owner,
            c.id         AS customer,
            cg.group_id,
            cg.group_code,
            cg.group_name,
            CASE WHEN DATE_TRUNC('month', c.created_at)::DATE = m.month THEN 1 ELSE 0 END AS is_new,
            CASE WHEN DATE_TRUNC('month', c.created_at)::DATE < m.month THEN 1 ELSE 0 END AS is_existing,
            CASE WHEN cg.rn = 1 THEN 1 ELSE 0 END AS is_primary,
            ARRAY_AGG(cg.group_id) OVER (PARTITION BY c.id, m.month) AS all_group_ids
        FROM months m
        JOIN wh_customer c
            ON DATE_TRUNC('month', c.created_at)::DATE <= m.month
        JOIN customer_group_ranked cg ON cg.customer = c.id
        LEFT JOIN customer_owner co ON co.customer = c.id
        `;
        return this.pool.query(text);
    }

    async sync(){
        return this.init();
    }

    async write(){}

    permissions(){
        return {
            read: auth.VIEW.id,
        }
    }
}

module.exports = BTDMemberMonthly;
