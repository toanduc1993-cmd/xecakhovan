const { Model, DATATYPES } = require('template-core').models;
const auth = require('../auth');

/**
 * View: vw_loyalty_point_monthly
 * 1 row per (month × owner × point_type × primary_group).
 * Dùng cho Chart 4: Phân bổ điểm tích lũy theo nhóm KH.
 */
class LoyaltyPointMonthly extends Model {
    constructor(db) {
        super('vw_loyalty_point_monthly', {
            id:               { pk: true, datatype: DATATYPES.INTEGER, label: 'ID' },
            month:            { datatype: DATATYPES.DATE, label: 'Tháng' },
            owner:            { datatype: DATATYPES.INTEGER, label: 'Chủ hàng', relationship: { model: 'wh.storer' } },
            point_type:       { datatype: DATATYPES.INTEGER, label: 'Loại điểm', relationship: { model: 'loyalty.point.type' } },
            point_type_name:  { datatype: DATATYPES.STRING, label: 'Tên loại điểm' },
            point_kind:       { datatype: DATATYPES.STRING, label: 'Phân loại điểm' },
            group_code:       { datatype: DATATYPES.STRING, label: 'Mã nhóm' },
            group_name:       { datatype: DATATYPES.STRING, label: 'Nhóm KH' },
            points_earned:    { datatype: DATATYPES.DECIMAL, label: 'Điểm tích lũy' },
            points_spent:     { datatype: DATATYPES.DECIMAL, label: 'Điểm đã tiêu' },
            customer_count:   { datatype: DATATYPES.INTEGER, label: 'Số KH' },
        }, db);
        this.name = 'loyalty.point.monthly';
    }

    async _drop() {}

    async init() {
        const sql = `
            DROP VIEW IF EXISTS ${this.tableName};
            CREATE VIEW ${this.tableName} AS
            WITH primary_group AS (
                SELECT
                    cgm.customer,
                    g.code AS group_code,
                    g.name AS group_name,
                    ROW_NUMBER() OVER (PARTITION BY cgm.customer ORDER BY g.id) AS rn
                FROM sale_customer_group_member cgm
                JOIN sale_customer_group g ON g.id = cgm.customer_group
            )
            SELECT
                ROW_NUMBER() OVER (ORDER BY DATE_TRUNC('month', t.created_at), t.owner, t.point_type, COALESCE(pg.group_code, 'N/A')) AS id,
                DATE_TRUNC('month', t.created_at)::DATE                                     AS month,
                t.owner,
                t.point_type,
                pt.name                                                                       AS point_type_name,
                pt.kind                                                                       AS point_kind,
                COALESCE(pg.group_code, 'N/A')                                               AS group_code,
                COALESCE(pg.group_name, 'Không có nhóm')                                     AS group_name,
                SUM(CASE WHEN t.points > 0 THEN t.points ELSE 0 END)::NUMERIC               AS points_earned,
                SUM(CASE WHEN t.points < 0 THEN ABS(t.points) ELSE 0 END)::NUMERIC          AS points_spent,
                COUNT(DISTINCT t.customer)                                                    AS customer_count
            FROM loyalty_point_transaction t
            JOIN loyalty_point_type pt ON pt.id = t.point_type
            LEFT JOIN primary_group pg ON pg.customer = t.customer AND pg.rn = 1
            GROUP BY
                DATE_TRUNC('month', t.created_at),
                t.owner,
                t.point_type,
                pt.name,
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

module.exports = LoyaltyPointMonthly;
