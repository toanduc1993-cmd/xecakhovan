const { Model, DATATYPES } = require('template-core').models;
const auth = require('../auth');

/**
 * View: vw_loyalty_member_points
 * 1 row per (member × loại điểm TIÊU DÙNG) — điểm xét hạng tương ứng được GỘP vào cùng dòng.
 *
 * Cột điểm tiêu dùng:
 *  - lifetime_earned: tổng tích lũy từ đầu (dùng cho màn hình tổng điểm).
 *  - ytd_earned:      tổng tích lũy từ đầu năm hiện tại.
 *  - balance:         số dư hiện tại (= lifetime_earned − lifetime_spent).
 *  - available:       điểm khả dụng (matured, chưa hết hạn, remaining > 0).
 *  - last_earn_at:    lần tích điểm gần nhất (dùng cho cron clear inactive).
 *
 * Cột điểm xét hạng (tiền tố rank_) + tier/tier_name lấy từ loại điểm xét hạng ghép cặp.
 *  - rank_ytd_earned: CƠ SỞ XÉT HẠNG — recompute_tier so số này với loyalty_tier.min_points.
 *
 * GHÉP CẶP qua FK `loyalty_point_type.rank_of` — loại xét hạng trỏ về loại tiêu dùng của nó.
 * (Trước đây ghép bằng quy ước mã <mã>_XH; đổi mã là gãy ghép im lặng nên đã thay bằng FK.)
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
            point_kind:       { datatype: DATATYPES.STRING, label: 'Phân loại điểm' },
            rank_point_type:  { datatype: DATATYPES.INTEGER, label: 'Loại điểm xét hạng',
                                relationship: { model: 'loyalty.point.type' } },
            rank_point_type_name: { datatype: DATATYPES.STRING, label: 'Tên loại điểm xét hạng' },
            rank_lifetime_earned: { datatype: DATATYPES.DECIMAL, label: 'Điểm xét hạng lũy kế' },
            rank_ytd_earned:  { datatype: DATATYPES.DECIMAL, label: 'Điểm xét hạng trong năm' },
            rank_balance:     { datatype: DATATYPES.DECIMAL, label: 'Số dư điểm xét hạng' },
            tier:             { datatype: DATATYPES.INTEGER, label: 'Hạng',
                                relationship: { model: 'loyalty.tier' } },
            tier_name:        { datatype: DATATYPES.STRING, label: 'Tên hạng' },
            joined_at:        { datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày tham gia' },
            lifetime_earned:  { datatype: DATATYPES.DECIMAL, label: 'Tổng tích lũy' },
            lifetime_spent:   { datatype: DATATYPES.DECIMAL, label: 'Tổng đã tiêu' },
            balance:          { datatype: DATATYPES.DECIMAL, label: 'Số dư' },
            available:        { datatype: DATATYPES.DECIMAL, label: 'Khả dụng' },
            ytd_earned:       { datatype: DATATYPES.DECIMAL, label: 'Tích lũy từ đầu năm' },
            ytd_spent:        { datatype: DATATYPES.DECIMAL, label: 'Đã tiêu trong năm' },
            last_earn_at:     { datatype: DATATYPES.TIMESTAMPTZ, label: 'Lần tích gần nhất' },
        }, db);
        this.name = 'loyalty.member.points';
    }

    async _drop() {}

    async init() {
        // Biểu thức tổng hợp dùng chung cho 2 mức khoá (member / customer).
        const aggExpr = (alias = 't') => `
            SUM(CASE WHEN ${alias}.points > 0 THEN ${alias}.points ELSE 0 END)::NUMERIC      AS lifetime_earned,
            SUM(CASE WHEN ${alias}.points < 0 THEN ABS(${alias}.points) ELSE 0 END)::NUMERIC AS lifetime_spent,
            SUM(${alias}.points)::NUMERIC                                                     AS balance,
            COALESCE(SUM(
                CASE
                    WHEN ${alias}.remaining > 0
                         AND (${alias}.matures_at IS NULL OR ${alias}.matures_at <= NOW())
                         AND (${alias}.expires_at IS NULL OR ${alias}.expires_at > NOW())
                    THEN ${alias}.remaining
                    ELSE 0
                END
            ), 0)::NUMERIC                                                                     AS available,
            GREATEST(0, SUM(CASE
                    WHEN ${alias}.created_at >= DATE_TRUNC('year', NOW())
                         AND ${alias}.reason IN ('program_award', 'manual_adjust', 'return_deduct')
                    THEN ${alias}.points
                    ELSE 0
                END))::NUMERIC                                                                  AS ytd_earned,
            SUM(CASE
                    WHEN ${alias}.created_at >= DATE_TRUNC('year', NOW()) AND ${alias}.points < 0
                    THEN ABS(${alias}.points) ELSE 0
                END)::NUMERIC                                                                     AS ytd_spent,
            MAX(CASE WHEN ${alias}.points > 0 THEN ${alias}.created_at ELSE NULL END)          AS last_earn_at`;

        // Điểm GLOBAL (point_type.owner IS NULL) thuộc về KHÁCH HÀNG, không theo chủ hàng:
        // ledger duy trì balance_after/remaining theo customer (FEFO xuyên chủ hàng) và
        // available_balance() khi tiêu điểm cũng khoá theo customer. Nên với điểm global
        // phải tổng hợp theo customer để list/detail KHỚP số điểm thực tiêu được.
        // Điểm theo chủ hàng (owner-specific) vẫn tổng hợp theo member.
        const sql = `
            DROP VIEW IF EXISTS ${this.tableName};
            CREATE VIEW ${this.tableName} AS
            WITH agg_member AS (
                SELECT t.member, t.point_type, ${aggExpr('t')}
                FROM loyalty_point_transaction t
                GROUP BY t.member, t.point_type
            ),
            agg_customer AS (
                SELECT t.customer, t.point_type, ${aggExpr('t')}
                FROM loyalty_point_transaction t
                GROUP BY t.customer, t.point_type
            ),
            member_pt AS (
                SELECT DISTINCT member, point_type FROM loyalty_point_transaction
            ),
            -- Ghép qua FK rank_of. Model chặn sẵn: chỉ loại 'rank' có rank_of, đích phải là
            -- loại 'spend' cùng chủ hàng — nên ở đây không cần kiểm lại.
            rank_link AS (
                SELECT rk.rank_of AS spend_id, rk.id AS rank_id, rk.name AS rank_name
                  FROM loyalty_point_type rk
                 WHERE rk.kind = 'rank' AND rk.rank_of IS NOT NULL
            )
            SELECT
                ROW_NUMBER() OVER (ORDER BY mp.member, mp.point_type)       AS id,
                mp.member,
                lm.owner,
                s.name                                                       AS owner_name,
                lm.customer,
                c.code                                                       AS customer_code,
                c.name                                                       AS customer_name,
                mp.point_type,
                pt.name                                                      AS point_type_name,
                pt.kind                                                      AS point_kind,
                rl.rank_id                                                   AS rank_point_type,
                rl.rank_name                                                 AS rank_point_type_name,
                -- Hạng thuộc về loại điểm XÉT HẠNG, không phải loại đang đứng ở dòng này.
                mt.tier                                                      AS tier,
                tr.name                                                      AS tier_name,
                lm.joined_at                                                 AS joined_at,
                CASE WHEN pt.owner IS NULL THEN ac.lifetime_earned ELSE am.lifetime_earned END AS lifetime_earned,
                CASE WHEN pt.owner IS NULL THEN ac.lifetime_spent  ELSE am.lifetime_spent  END AS lifetime_spent,
                CASE WHEN pt.owner IS NULL THEN ac.balance         ELSE am.balance         END AS balance,
                CASE WHEN pt.owner IS NULL THEN ac.available       ELSE am.available       END AS available,
                CASE WHEN pt.owner IS NULL THEN ac.ytd_earned      ELSE am.ytd_earned      END AS ytd_earned,
                CASE WHEN pt.owner IS NULL THEN ac.ytd_spent       ELSE am.ytd_spent       END AS ytd_spent,
                CASE WHEN pt.owner IS NULL THEN ac.last_earn_at    ELSE am.last_earn_at    END AS last_earn_at,
                -- Điểm xét hạng: khoá theo customer nếu loại đó global, ngược lại theo member
                -- (cùng quy tắc với điểm tiêu dùng ở trên).
                COALESCE(CASE WHEN rpt.owner IS NULL THEN rac.lifetime_earned ELSE ram.lifetime_earned END, 0) AS rank_lifetime_earned,
                COALESCE(CASE WHEN rpt.owner IS NULL THEN rac.ytd_earned      ELSE ram.ytd_earned      END, 0) AS rank_ytd_earned,
                COALESCE(CASE WHEN rpt.owner IS NULL THEN rac.balance         ELSE ram.balance         END, 0) AS rank_balance
            FROM member_pt mp
            JOIN loyalty_member lm ON lm.id = mp.member
            JOIN loyalty_point_type pt ON pt.id = mp.point_type
            LEFT JOIN agg_member   am ON am.member = mp.member     AND am.point_type = mp.point_type
            LEFT JOIN agg_customer ac ON ac.customer = lm.customer AND ac.point_type = mp.point_type
            LEFT JOIN wh_customer c ON c.id = lm.customer
            LEFT JOIN wh_storer s ON s.id = lm.owner
            LEFT JOIN rank_link rl ON rl.spend_id = mp.point_type
            LEFT JOIN loyalty_point_type rpt ON rpt.id = rl.rank_id
            LEFT JOIN agg_member   ram ON ram.member = mp.member     AND ram.point_type = rl.rank_id
            LEFT JOIN agg_customer rac ON rac.customer = lm.customer AND rac.point_type = rl.rank_id
            LEFT JOIN loyalty_member_tier mt
                   ON mt.member = mp.member AND mt.point_type = rl.rank_id
            LEFT JOIN loyalty_tier tr ON tr.id = mt.tier
            -- Chỉ 1 dòng / (member × loại điểm tiêu dùng). Dòng của loại xét hạng bị loại ra
            -- vì số liệu của nó đã nằm ở các cột rank_* trên chính dòng tiêu dùng.
            WHERE pt.kind <> 'rank'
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
