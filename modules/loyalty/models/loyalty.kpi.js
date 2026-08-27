const { Model, DATATYPES } = require('template-core').models;
const auth = require('../auth');

/**
 * View: vw_loyalty_kpi
 * 1 row per (owner × point_type) — KPI aggregates toàn bộ lịch sử điểm.
 * Dùng cho 5 KPI cards trên Loyalty Dashboard.
 */
class LoyaltyKpi extends Model {
    constructor(db) {
        super('vw_loyalty_kpi', {
            id:                { pk: true, datatype: DATATYPES.INTEGER, label: 'ID' },
            owner:             { datatype: DATATYPES.INTEGER, label: 'Chủ hàng', relationship: { model: 'wh.storer' } },
            point_type:        { datatype: DATATYPES.INTEGER, label: 'Loại điểm', relationship: { model: 'loyalty.point.type' } },
            point_type_name:   { datatype: DATATYPES.STRING, label: 'Tên loại điểm' },
            point_kind:        { datatype: DATATYPES.STRING, label: 'Phân loại điểm' },
            total_earned:      { datatype: DATATYPES.DECIMAL, label: 'Tổng tích lũy' },
            total_spent:       { datatype: DATATYPES.DECIMAL, label: 'Tổng đã tiêu' },
            total_outstanding: { datatype: DATATYPES.DECIMAL, label: 'Điểm outstanding' },
            usage_rate:        { datatype: DATATYPES.DECIMAL, label: 'Tỷ lệ sử dụng (%)' },
            liability_vnd:     { datatype: DATATYPES.DECIMAL, label: 'Liability (VNĐ)' },
        }, db);
        this.name = 'loyalty.kpi';
    }

    async _drop() {}

    async init() {
        const sql = `
            DROP VIEW IF EXISTS ${this.tableName};
            CREATE VIEW ${this.tableName} AS
            SELECT
                ROW_NUMBER() OVER (ORDER BY t.owner, t.point_type) AS id,
                t.owner,
                t.point_type,
                pt.name AS point_type_name,
                pt.kind AS point_kind,
                COALESCE(pt.value_per_point, 0) AS value_per_point,
                SUM(CASE WHEN t.points > 0 THEN t.points ELSE 0 END)::NUMERIC          AS total_earned,
                SUM(CASE WHEN t.points < 0 THEN ABS(t.points) ELSE 0 END)::NUMERIC     AS total_spent,
                SUM(t.points)::NUMERIC                                                   AS total_outstanding,
                CASE WHEN SUM(CASE WHEN t.points > 0 THEN t.points ELSE 0 END) > 0
                     THEN ROUND(
                         SUM(CASE WHEN t.points < 0 THEN ABS(t.points) ELSE 0 END) * 100.0
                         / SUM(CASE WHEN t.points > 0 THEN t.points ELSE 0 END), 1)::NUMERIC
                     ELSE 0::NUMERIC END                                                 AS usage_rate,
                (SUM(t.points) * COALESCE(pt.value_per_point, 0))::NUMERIC              AS liability_vnd
            FROM loyalty_point_transaction t
            JOIN loyalty_point_type pt ON pt.id = t.point_type
            GROUP BY t.owner, t.point_type, pt.name, pt.kind, pt.value_per_point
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

module.exports = LoyaltyKpi;
