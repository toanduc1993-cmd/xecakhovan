const { BaseCondition } = require('../../loyalty/providers/base');

/**
 * Condition: chỉ áp dụng khi đơn hàng được tạo bởi BTNET Saleman.
 *
 * opts:
 *  - enabled: bool (mặc định true)
 *
 * Note: chỉ meaningful với trigger `order_created` — ctx cần `order.created_by`.
 */
class BtnetSalemanOnlyCondition extends BaseCondition {
    async check(ctx, db) {
        if (this.opts.enabled === false) return true;
        if (!ctx.order || !ctx.order.created_by) return false;
        const User = db.getModel('user');
        const user = await User.first([['username', '=', ctx.order.created_by]]);
        if (!user) return false;
        const Saleman = db.getModel('bt.saleman');
        const found = await Saleman.first([['id', '=', user.id]]);
        return !!found;
    }
}

module.exports = BtnetSalemanOnlyCondition;
