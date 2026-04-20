const core = require('template-core');
const { DATATYPES, Model } = core.models;

const auth = require('../auth');

class LoyaltyMemberTier extends Model {
    constructor(db) {
        super('loyalty_member_tier', {
            id:         { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            member:     { datatype: DATATYPES.INTEGER, required: true,
                          relationship: { model: 'loyalty.member', ondelete: 'CASCADE' },
                          label: 'Thành viên' },
            point_type: { datatype: DATATYPES.INTEGER, required: true,
                          relationship: { model: 'loyalty.point.type', ondelete: 'CASCADE' },
                          label: 'Loại điểm' },
            tier:       { datatype: DATATYPES.INTEGER,
                          relationship: { model: 'loyalty.tier', ondelete: 'SET NULL' },
                          label: 'Hạng' },
        }, db);
        this._unique = ['member', 'point_type'];
    }

    permissions() {
        return {
            read:   auth.MEMBER_VIEW.id,
            write:  auth.MANAGE.id,
            delete: false,
        };
    }

    async init() {
        await super.init();
        await this._post_schema();
    }

    async sync() {
        await super.sync();
        await this._post_schema();
    }

    async _post_schema() {
        await this.pool.query(
            `CREATE INDEX IF NOT EXISTS idx_loyalty_member_tier_member
                 ON ${this.tableName} (member)`
        );
    }

    async tiers_for_member(memberId) {
        const rs = await this.pool.query({
            text: `SELECT mt.point_type, mt.tier,
                          t.code AS tier_code, t.name AS tier_name,
                          pt.code AS point_type_code, pt.name AS point_type_name
                     FROM ${this.tableName} mt
                LEFT JOIN loyalty_tier t ON t.id = mt.tier
                LEFT JOIN loyalty_point_type pt ON pt.id = mt.point_type
                    WHERE mt.member = $1 AND mt.tier IS NOT NULL
                 ORDER BY pt.id`,
            values: [memberId],
        });
        return rs.rows;
    }
}

module.exports = LoyaltyMemberTier;
