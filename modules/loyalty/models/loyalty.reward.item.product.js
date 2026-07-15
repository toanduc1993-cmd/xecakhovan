const core = require('template-core');
const { DATATYPES, Model } = core.models;

const auth = require('../auth');

/** Dòng sản phẩm của một quà (combo): 1 reward.item gồm nhiều sản phẩm. */
class LoyaltyRewardItemProduct extends Model {
    constructor(db) {
        super('loyalty_reward_item_product', {
            id:          { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            reward_item: { datatype: DATATYPES.INTEGER, required: true,
                           relationship: { model: 'loyalty.reward.item', ondelete: 'CASCADE' },
                           label: 'Quà' },
            product:     { datatype: DATATYPES.INTEGER, required: true,
                           relationship: { model: 'product', ondelete: 'RESTRICT' },
                           label: 'Sản phẩm' },
            unit:        { datatype: DATATYPES.INTEGER,
                           relationship: { model: 'res.unit', ondelete: 'RESTRICT' },
                           label: 'Đơn vị tính' },
            quantity:    { datatype: DATATYPES.DECIMAL, required: true, default: '1', label: 'Số lượng' },
            ordering:    { datatype: DATATYPES.SMALLINT, default: '0', label: 'Thứ tự' },
        }, db);
    }

    permissions() {
        return {
            read:   auth.VIEW.id,
            write:  auth.REWARD_MANAGE.id,
            delete: auth.REWARD_MANAGE.id,
        };
    }
}

module.exports = LoyaltyRewardItemProduct;
