const { Model, DATATYPES } = require('template-core').models;
const auth = require('../auth');

/**
 * View: vw_loyalty_tier_snapshot
 * 1 row per (owner × point_type × tier × primary_group) — snapshot hiện tại.
 * Dùng cho Chart 5: Phân hạng thành viên theo nhóm KH.
 */
class LoyaltyTierSnapshot extends Model {
    constructor(db) {
        super('vw_loyalty_tier_snapshot', {
            id:               { pk: true, datatype: DATATYPES.INTEGER, label: 'ID' },
            owner:            { datatype: DATATYPES.INTEGER, label: 'Chủ hàng', relationship: { model: 'wh.storer' } },
            point_type:       { datatype: DATATYPES.INTEGER, label: 'Loại điểm', relationship: { model: 'loyalty.point.type' } },
            point_type_name:  { datatype: DATATYPES.STRING, label: 'Tên loại điểm' },
            point_kind:       { datatype: DATATYPES.STRING, label: 'Phân loại điểm' },
            tier_name:        { datatype: DATATYPES.STRING, label: 'Hạng' },
            tier_code:        { datatype: DATATYPES.STRING, label: 'Mã hạng' },
            tier_ordering:    { datatype: DATATYPES.INTEGER, label: 'Thứ tự hạng' },
            group_code:       { datatype: DATATYPES.STRING, label: 'Mã nhóm' },
            group_name:       { datatype: DATATYPES.STRING, label: 'Nhóm KH' },
            member_count:     { datatype: DATATYPES.INTEGER, label: 'Số thành viên' },
        }, db);
        this.name = 'loyalty.tier.snapshot';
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
                ROW_NUMBER() OVER (
                    ORDER BY lm.owner, mt.point_type,
                             COALESCE(tr.ordering, 99), COALESCE(pg.group_code, 'N/A')
                ) AS id,
                lm.owner,
                mt.point_type,
                pt.name                                     AS point_type_name,
                pt.kind                                     AS point_kind,
                COALESCE(tr.name, 'Chưa xếp hạng')          AS tier_name,
                COALESCE(tr.code, 'none')                    AS tier_code,
                COALESCE(tr.ordering, 99)                    AS tier_ordering,
                COALESCE(pg.group_code, 'N/A')               AS group_code,
                COALESCE(pg.group_name, 'Không có nhóm')     AS group_name,
                COUNT(DISTINCT lm.id)                        AS member_count
            FROM loyalty_member lm
            JOIN loyalty_member_tier mt ON mt.member = lm.id
            LEFT JOIN loyalty_tier tr ON tr.id = mt.tier
            JOIN loyalty_point_type pt ON pt.id = mt.point_type
            LEFT JOIN primary_group pg ON pg.customer = lm.customer AND pg.rn = 1
            GROUP BY
                lm.owner,
                mt.point_type,
                pt.name,
                pt.kind,
                COALESCE(tr.name, 'Chưa xếp hạng'),
                COALESCE(tr.code, 'none'),
                COALESCE(tr.ordering, 99),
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

module.exports = LoyaltyTierSnapshot;
