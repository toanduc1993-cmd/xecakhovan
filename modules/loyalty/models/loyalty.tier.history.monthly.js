const { Model, DATATYPES } = require('template-core').models;
const auth = require('../auth');

/**
 * View: vw_loyalty_tier_history_monthly
 * 1 row per (month × owner × point_type) — biến động hạng theo tháng.
 * Dùng cho Chart 6: Biến động hạng thành viên (Combo: Column lên/xuống + Line net_growth).
 */
class LoyaltyTierHistoryMonthly extends Model {
    constructor(db) {
        super('vw_loyalty_tier_history_monthly', {
            id:          { pk: true, datatype: DATATYPES.INTEGER, label: 'ID' },
            month:       { datatype: DATATYPES.DATE, label: 'Tháng' },
            owner:       { datatype: DATATYPES.INTEGER, label: 'Chủ hàng', relationship: { model: 'wh.storer' } },
            point_type:  { datatype: DATATYPES.INTEGER, label: 'Loại điểm', relationship: { model: 'loyalty.point.type' } },
            upgraded:    { datatype: DATATYPES.INTEGER, label: 'Lên hạng' },
            downgraded:  { datatype: DATATYPES.INTEGER, label: 'Xuống hạng' },
            unchanged:   { datatype: DATATYPES.INTEGER, label: 'Đứng yên' },
            net_growth:  { datatype: DATATYPES.INTEGER, label: 'Net Growth' },
        }, db);
        this.name = 'loyalty.tier.history.monthly';
    }

    async _drop() {}

    async init() {
        const sql = `
            DROP VIEW IF EXISTS ${this.tableName};
            CREATE VIEW ${this.tableName} AS
            SELECT
                ROW_NUMBER() OVER (ORDER BY DATE_TRUNC('month', h.changed_at), lm.owner, h.point_type) AS id,
                DATE_TRUNC('month', h.changed_at)::DATE AS month,
                lm.owner,
                h.point_type,
                SUM(CASE
                    WHEN h.old_tier IS NULL AND h.new_tier IS NOT NULL THEN 1
                    WHEN h.old_tier IS NOT NULL AND h.new_tier IS NOT NULL
                         AND COALESCE(nt.ordering, 0) > COALESCE(ot.ordering, -1) THEN 1
                    ELSE 0 END)::INTEGER AS upgraded,
                SUM(CASE
                    WHEN h.old_tier IS NOT NULL AND h.new_tier IS NOT NULL
                         AND COALESCE(nt.ordering, 99) < COALESCE(ot.ordering, 100) THEN 1
                    ELSE 0 END)::INTEGER AS downgraded,
                SUM(CASE
                    WHEN h.old_tier IS NOT NULL AND h.new_tier IS NOT NULL
                         AND h.old_tier = h.new_tier THEN 1
                    ELSE 0 END)::INTEGER AS unchanged,
                (
                    SUM(CASE
                        WHEN h.old_tier IS NULL AND h.new_tier IS NOT NULL THEN 1
                        WHEN h.old_tier IS NOT NULL AND h.new_tier IS NOT NULL
                             AND COALESCE(nt.ordering, 0) > COALESCE(ot.ordering, -1) THEN 1
                        ELSE 0 END)
                    -
                    SUM(CASE
                        WHEN h.old_tier IS NOT NULL AND h.new_tier IS NOT NULL
                             AND COALESCE(nt.ordering, 99) < COALESCE(ot.ordering, 100) THEN 1
                        ELSE 0 END)
                )::INTEGER AS net_growth
            FROM loyalty_member_tier_history h
            JOIN loyalty_member lm ON lm.id = h.member
            LEFT JOIN loyalty_tier ot ON ot.id = h.old_tier
            LEFT JOIN loyalty_tier nt ON nt.id = h.new_tier
            GROUP BY
                DATE_TRUNC('month', h.changed_at),
                lm.owner,
                h.point_type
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

module.exports = LoyaltyTierHistoryMonthly;
