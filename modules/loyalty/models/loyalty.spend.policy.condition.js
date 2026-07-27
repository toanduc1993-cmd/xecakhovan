const core = require('template-core');
const { DATATYPES, Model } = core.models;

const auth = require('../auth');

class LoyaltySpendPolicyCondition extends Model {
    constructor(db) {
        super('loyalty_spend_policy_condition', {
            id:                 { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            policy:             { datatype: DATATYPES.INTEGER, required: true,
                                  relationship: { model: 'loyalty.spend.policy', ondelete: 'CASCADE' },
                                  label: 'Chính sách' },
            condition_provider: { datatype: DATATYPES.SHORT_STRING, required: true, label: 'Provider' },
            config:             { datatype: DATATYPES.JSONB, label: 'Cấu hình' },
            notes:              { datatype: DATATYPES.STRING, label: 'Ghi chú' },
            ordering:           { datatype: DATATYPES.SMALLINT, default: '0', label: 'Thứ tự' },
        }, db);
    }

    permissions() {
        return {
            read:   auth.VIEW.id,
            write:  auth.SPEND_POLICY.id,
            delete: auth.SPEND_POLICY.id,
        };
    }
}

module.exports = LoyaltySpendPolicyCondition;
