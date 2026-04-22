const { Model, DATATYPES } = require('template-core').models;
const auth = require('../auth');

/**
 * View btd.member.channel.monthly — 1 row / (tháng × customer_group).
 *
 * Join vw_sale_gt_report với sale_customer_group_member để biết KH thuộc nhóm nào,
 * group theo tháng × customer_group.
 *
 * Dashboard "Toàn kênh" lọc nhóm kênh bằng domain `group_code LIKE 'BTNET-%'` (đặt
 * trong rp.basic.domains) để hiển thị 4 kênh: Key Account / Shop / Sỉ lớn / Sỉ nhỏ.
 */
class BTDMemberChannelMonthly extends Model {
    constructor(db) {
        super('mv_btd_member_channel_monthly', {
            id:           { pk: true, datatype: DATATYPES.INTEGER, label: 'ID' },
            month:        { datatype: DATATYPES.DATE, label: 'Tháng' },
            customer:     { datatype: DATATYPES.INTEGER, label: 'Khách hàng', relationship: { model: 'wh.customer' } },
            owner:        { datatype: DATATYPES.INTEGER, label: 'Chủ hàng', relationship: { model: 'wh.storer' } },
            customer_group: { datatype: DATATYPES.INTEGER, label: 'Nhóm KH', relationship: { model: 'sale.customer.group' } },
            group_code:   { datatype: DATATYPES.STRING, label: 'Mã nhóm' },
            group_name:   { datatype: DATATYPES.STRING, label: 'Tên nhóm' },
            revenue:      { datatype: DATATYPES.DECIMAL, label: 'Doanh thu' },
        }, db);
        this.name = 'btd.member.channel.monthly';
    }

    async _drop() {}

    async init() {
        // Ưu tiên channel = nhóm có name hoặc code LIKE 'BTNET%' / 'KÊNH%' /
        // flag meta.is_channel = true. Nếu không có nhóm nào match → lấy toàn
        // bộ group đã được gắn với KH trong sale (tránh chart trống).
        await this.pool.query(`DROP MATERIALIZED VIEW IF EXISTS ${this.tableName} CASCADE`);
        await this.pool.query(`DROP VIEW IF EXISTS ${this.tableName} CASCADE`);
        const text = `CREATE MATERIALIZED VIEW ${this.tableName} AS
        WITH channel_groups AS (
            SELECT g.id, g.code, g.name
            FROM sale_customer_group g
            WHERE
                g.name ILIKE 'BTNET%'
                OR g.name ILIKE '%kênh%'
                OR g.code ILIKE 'BTNET%'
                OR g.code ILIKE 'CH-%'
        ),
        effective_groups AS (
            SELECT id, code, name FROM channel_groups
            UNION
            SELECT id, code, name
            FROM sale_customer_group
            WHERE NOT EXISTS (SELECT 1 FROM channel_groups)
        )
        SELECT
            ROW_NUMBER() OVER (ORDER BY month, customer_group) AS id,
            month,
            customer,
            owner,
            customer_group,
            group_code,
            group_name,
            revenue
        FROM (
            SELECT
                DATE_TRUNC('month', gt.order_date AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS month,
                gt.customer AS customer,
                gt.owner    AS owner,
                g.id        AS customer_group,
                g.code      AS group_code,
                g.name      AS group_name,
                SUM(gt.price_discounted * gt.quantity * (1 + COALESCE(gt.vat, 0) / 100))::numeric AS revenue
            FROM mv_sale_gt_report gt
            JOIN sale_customer_group_member gm ON gm.customer = gt.customer
            JOIN effective_groups g ON g.id = gm.customer_group
            WHERE gt.order_date IS NOT NULL
            GROUP BY 1, 2, 3, 4, 5, 6
        ) s
        `;
        await this.pool.query(text);
        await this.pool.query(`CREATE UNIQUE INDEX ${this.tableName}_pk ON ${this.tableName}(id)`);
        await this.pool.query(`CREATE INDEX ${this.tableName}_month ON ${this.tableName}(month)`);
        await this.pool.query(`CREATE INDEX ${this.tableName}_customer_group ON ${this.tableName}(customer_group)`);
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

module.exports = BTDMemberChannelMonthly;
