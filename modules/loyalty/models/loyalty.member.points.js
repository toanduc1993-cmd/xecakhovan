const { Model, DATATYPES } = require('template-core').models;
const auth = require('../auth');

/**
 * View: vw_loyalty_member_points
 * 1 row per (member × point_type) — tổng hợp điểm tích lũy của thành viên.
 *
 *  - lifetime_earned: tổng tích lũy từ đầu (dùng cho màn hình tổng điểm).
 *  - ytd_earned:      tổng tích lũy từ đầu năm hiện tại (dùng xét hạng).
 *  - balance:         số dư hiện tại (= lifetime_earned − lifetime_spent).
 *  - available:       điểm khả dụng (matured, chưa hết hạn, remaining > 0).
 *  - last_earn_at:    lần tích điểm gần nhất (dùng cho cron clear inactive).
 */
class LoyaltyMemberPoints extends Model {
    constructor(db) {
        super('vw_loyalty_member_points', {
            id:               { pk: true, datatype: DATATYPES.INTEGER, label: 'ID' },
            member:           { datatype: DATATYPES.INTEGER, label: 'Thành viên',
                                relationship: { model: 'loyalty.member' } },
            owner:            { datatype: DATATYPES.INTEGER, label: 'Chủ hàng',
                                relationship: { model: 'wh.storer' } },
            owner_name:       { datatype: DATATYPES.STRING, label: 'Tên chủ hàng' },
            customer:         { datatype: DATATYPES.INTEGER, label: 'Khách hàng',
                                relationship: { model: 'wh.customer' } },
            customer_code:    { datatype: DATATYPES.STRING, label: 'Mã KH' },
            customer_name:    { datatype: DATATYPES.STRING, label: 'Tên KH' },
            point_type:       { datatype: DATATYPES.INTEGER, label: 'Loại điểm',
                                relationship: { model: 'loyalty.point.type' } },
            point_type_name:  { datatype: DATATYPES.STRING, label: 'Tên loại điểm' },
            tier:             { datatype: DATATYPES.INTEGER, label: 'Hạng',
                                relationship: { model: 'loyalty.tier' } },
            tier_name:        { datatype: DATATYPES.STRING, label: 'Tên hạng' },
            joined_at:        { datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày tham gia' },
            lifetime_earned:  { datatype: DATATYPES.DECIMAL, label: 'Tổng tích lũy' },
            lifetime_spent:   { datatype: DATATYPES.DECIMAL, label: 'Tổng đã tiêu' },
            balance:          { datatype: DATATYPES.DECIMAL, label: 'Số dư' },
            available:        { datatype: DATATYPES.DECIMAL, label: 'Khả dụng' },
            ytd_earned:       { datatype: DATATYPES.DECIMAL, label: 'Tích lũy từ đầu năm' },
            last_earn_at:     { datatype: DATATYPES.TIMESTAMPTZ, label: 'Lần tích gần nhất' },
        }, db);
        this.name = 'loyalty.member.points';
    }

    async _drop() {}

    async init() {
        const sql = `
            DROP VIEW IF EXISTS ${this.tableName};
            CREATE VIEW ${this.tableName} AS
            WITH agg AS (
                SELECT
                    t.member,
                    t.owner,
                    t.customer,
                    t.point_type,
                    SUM(CASE WHEN t.points > 0 THEN t.points ELSE 0 END)::NUMERIC      AS lifetime_earned,
                    SUM(CASE WHEN t.points < 0 THEN ABS(t.points) ELSE 0 END)::NUMERIC AS lifetime_spent,
                    SUM(t.points)::NUMERIC                                             AS balance,
                    COALESCE(SUM(
                        CASE
                            WHEN t.remaining > 0
                                 AND (t.matures_at IS NULL OR t.matures_at <= NOW())
                                 AND (t.expires_at IS NULL OR t.expires_at > NOW())
                            THEN t.remaining
                            ELSE 0
                        END
                    ), 0)::NUMERIC                                                     AS available,
                    GREATEST(0, SUM(CASE
                            WHEN t.created_at >= DATE_TRUNC('year', NOW())
                                 AND t.reason IN ('program_award', 'manual_adjust', 'return_deduct')
                            THEN t.points
                            ELSE 0
                        END))::NUMERIC                                                  AS ytd_earned,
                    MAX(CASE WHEN t.points > 0 THEN t.created_at ELSE NULL END)        AS last_earn_at
                FROM loyalty_point_transaction t
                GROUP BY t.member, t.owner, t.customer, t.point_type
            )
            SELECT
                ROW_NUMBER() OVER (ORDER BY a.member, a.point_type)         AS id,
                a.member,
                a.owner,
                s.name                                                       AS owner_name,
                a.customer,
                c.code                                                       AS customer_code,
                c.name                                                       AS customer_name,
                a.point_type,
                pt.name                                                      AS point_type_name,
                mt.tier                                                      AS tier,
                tr.name                                                      AS tier_name,
                lm.joined_at                                                 AS joined_at,
                a.lifetime_earned,
                a.lifetime_spent,
                a.balance,
                a.available,
                a.ytd_earned,
                a.last_earn_at
            FROM agg a
            JOIN loyalty_member lm ON lm.id = a.member
            JOIN loyalty_point_type pt ON pt.id = a.point_type
            LEFT JOIN wh_customer c ON c.id = a.customer
            LEFT JOIN wh_storer s ON s.id = a.owner
            LEFT JOIN loyalty_member_tier mt
                   ON mt.member = a.member AND mt.point_type = a.point_type
            LEFT JOIN loyalty_tier tr ON tr.id = mt.tier
        `;
        return this.pool.query(sql);
    }

    async sync() {
        return this.init();
    }

    async write() {}

    permissions() {
        return { read: auth.MEMBER_VIEW.id };
    }

    async search(domains, opts) {
        if (!this._user_can(auth.ALL_STORER)) {
            const SU = this.db.getModel('wh.storer.user');
            const my = await SU.search([['party', '=', this.user.party_id]]);
            if (Array.isArray(domains)) {
                domains.unshift(['owner', 'IN', my.map(s => s.storer)]);
            }
        }
        return this._search(domains, opts, {});
    }
}

module.exports = LoyaltyMemberPoints;
