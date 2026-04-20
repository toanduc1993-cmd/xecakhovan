const core = require('template-core');
const { DATATYPES, Model } = core.models;

const auth = require('../auth');

class LoyaltyTierHistory extends Model {
    constructor(db) {
        super('loyalty_member_tier_history', {
            id:         { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            member:     { datatype: DATATYPES.INTEGER, required: true,
                          relationship: { model: 'loyalty.member', ondelete: 'CASCADE' },
                          label: 'Thành viên' },
            point_type: { datatype: DATATYPES.INTEGER, required: true,
                          relationship: { model: 'loyalty.point.type', ondelete: 'CASCADE' },
                          label: 'Loại điểm' },
            old_tier:   { datatype: DATATYPES.INTEGER,
                          relationship: { model: 'loyalty.tier', ondelete: 'SET NULL' },
                          label: 'Hạng cũ' },
            new_tier:   { datatype: DATATYPES.INTEGER,
                          relationship: { model: 'loyalty.tier', ondelete: 'SET NULL' },
                          label: 'Hạng mới' },
            changed_at: { datatype: DATATYPES.TIMESTAMPTZ, required: true, default: 'NOW()', label: 'Thời điểm thay đổi' },
            reason:     { datatype: DATATYPES.STRING, label: 'Lý do' },
        }, db);
        this.name = 'loyalty.tier.history';
    }

    permissions() {
        return {
            read:   auth.MEMBER_VIEW.id,
            write:  false,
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
            `CREATE INDEX IF NOT EXISTS idx_loyalty_tier_history_member_type
                 ON ${this.tableName} (member, point_type, changed_at)`
        );
    }
}

module.exports = LoyaltyTierHistory;
