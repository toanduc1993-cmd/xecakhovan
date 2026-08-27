const { Model, DATATYPES } = require('template-core').models;
const auth = require('../auth');

/**
 * View: vw_loyalty_point_balance_monthly
 * 1 row per (month × owner × point_type × primary_group).
 * balance = tổng tích lũy điểm đến hết tháng đó (số dư cuối tháng).
 * Dùng cho Chart: Số dư điểm theo nhóm KH theo tháng.
 */
class LoyaltyPointBalanceMonthly extends Model {
    constructor(db) {
        super('vw_loyalty_point_balance_monthly', {
            id:             { pk: true, datatype: DATATYPES.INTEGER, label: 'ID' },
            month:          { datatype: DATATYPES.DATE, label: 'Tháng' },
            owner:          { datatype: DATATYPES.INTEGER, label: 'Chủ hàng', relationship: { model: 'wh.storer' } },
            point_type:     { datatype: DATATYPES.INTEGER, label: 'Loại điểm', relationship: { model: 'loyalty.point.type' } },
            point_kind:     { datatype: DATATYPES.STRING, label: 'Phân loại điểm' },
            group_code:     { datatype: DATATYPES.STRING, label: 'Mã nhóm' },
            group_name:     { datatype: DATATYPES.STRING, label: 'Nhóm KH' },
            balance:        { datatype: DATATYPES.DECIMAL, label: 'Số dư điểm' },
        }, db);
        this.name = 'loyalty.point.balance.monthly';
    }

    async _drop() {}

    async init() {
        const sql = `
            DROP VIEW IF EXISTS ${this.tableName};
            CREATE VIEW ${this.tableName} AS
            WITH months AS (
                SELECT DISTINCT DATE_TRUNC('month', created_at) AS month
                FROM loyalty_point_transaction
            ),
            primary_group AS (
                SELECT
                    cgm.customer,
                    g.code AS group_code,
                    g.name AS group_name,
                    ROW_NUMBER() OVER (PARTITION BY cgm.customer ORDER BY g.id) AS rn
                FROM sale_customer_group_member cgm
                JOIN sale_customer_group g ON g.id = cgm.customer_group
            )
            SELECT
                ROW_NUMBER() OVER (
                    ORDER BY m.month, t.owner, t.point_type, COALESCE(pg.group_code, 'N/A')
                ) AS id,
                m.month::DATE                                   AS month,
                t.owner,
                t.point_type,
                pt.kind                                         AS point_kind,
                COALESCE(pg.group_code, 'N/A')                 AS group_code,
                COALESCE(pg.group_name, 'Không có nhóm')       AS group_name,
                SUM(t.points)::NUMERIC                          AS balance
            FROM months m
            JOIN loyalty_point_transaction t
                ON DATE_TRUNC('month', t.created_at) <= m.month
            JOIN loyalty_point_type pt ON pt.id = t.point_type
            LEFT JOIN primary_group pg
                ON pg.customer = t.customer AND pg.rn = 1
            GROUP BY
                m.month,
                t.owner,
                t.point_type,
                pt.kind,
                COALESCE(pg.group_code, 'N/A'),
                COALESCE(pg.group_name, 'Không có nhóm')
        `;
        return this.pool.query(sql);
    }

    async sync() {
        return this.init();
    }

    async write() {}

    permissions() {
        return { read: auth.VIEW.id };
    }
}

module.exports = LoyaltyPointBalanceMonthly;
