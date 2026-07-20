const core = require('template-core');
const { DATATYPES, Model } = core.models;

const auth = require('../auth');

/**
 * Bridge N-N: 1 policy áp cho các quà cụ thể.
 * Nếu 1 policy KHÔNG có dòng nào trong bảng này → áp cho toàn bộ quà cùng owner+point_type
 * (behavior mặc định trước khi có scope hẹp).
 */
class LoyaltySpendPolicyReward extends Model {
    constructor(db) {
        super('loyalty_spend_policy_reward', {
            id:          { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            policy:      { datatype: DATATYPES.INTEGER, required: true,
                           relationship: { model: 'loyalty.spend.policy', ondelete: 'CASCADE' },
                           label: 'Chính sách' },
            reward_item: { datatype: DATATYPES.INTEGER, required: true,
                           relationship: { model: 'loyalty.reward.item', ondelete: 'CASCADE' },
                           label: 'Quà' },
        }, db);
        this._unique = ['policy', 'reward_item'];
    }

    permissions() {
        return {
            read:   auth.VIEW.id,
            write:  auth.SPEND_POLICY.id,
            delete: auth.SPEND_POLICY.id,
        };
    }
}

module.exports = LoyaltySpendPolicyReward;
