const { BaseCondition } = require('../base');

/**
 * Giới hạn số lần đổi quà của một thành viên.
 *
 * opts:
 *  - limit: số lần đổi tối đa (INT). Trống/<=0 = không giới hạn.
 *  - period: 'all' (mọi thời điểm) | 'month' (trong tháng hiện tại). Default 'all'.
 *
 * ctx cần: owner, member (loyalty.member id), point_type.
 */
class MaxRedemptionsCondition extends BaseCondition {
    async check(ctx, db) {
        const limit = parseInt(this.opts.limit);
        if (!Number.isFinite(limit) || limit <= 0) return true;
        if (!ctx.member) return true;

        const Redemption = db.getModel('loyalty.redemption', { user: { username: 'system', admin: true } });
        const domains = [
            ['member', '=', ctx.member],
            ['status', '=', 'done'],
        ];
        if (ctx.point_type) domains.push(['point_type', '=', ctx.point_type]);
        if (this.opts.period === 'month') {
            const now = new Date();
            const start = new Date(now.getFullYear(), now.getMonth(), 1);
            domains.push(['created_at', '>=', start]);
        }
        const used = await Redemption.count(domains);
        return used < limit;
    }
}

module.exports = MaxRedemptionsCondition;
