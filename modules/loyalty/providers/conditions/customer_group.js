const { BaseCondition } = require('../base');

class CustomerGroupCondition extends BaseCondition {
    async check(ctx, db) {
        const ids = (this.opts.customer_groups || []).map(g => g.id || g).filter(Boolean);
        if (!ids.length) return true;
        if (!ctx.customer) return false;
        const Member = db.getModel('sale.customer.group.member');
        const found = await Member.first([
            ['customer', '=', ctx.customer],
            ['customer_group', 'IN', ids],
        ]);
        return !!found;
    }
}

module.exports = CustomerGroupCondition;
