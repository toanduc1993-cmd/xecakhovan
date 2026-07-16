const { BaseCondition } = require('../base');

/**
 * Điều kiện tuổi thành viên: số ngày kể từ loyalty_member.joined_at.
 *
 * opts:
 *   - min_days: (optional) tuổi tối thiểu, tính theo ngày kể từ joined_at
 *   - max_days: (optional) tuổi tối đa
 *
 * ctx cần: member (loyalty.member id). Nếu member chưa tồn tại → fail (chưa đủ điều kiện).
 */
class MemberTenureCondition extends BaseCondition {
    async check(ctx, db) {
        const min = parseFloat(this.opts.min_days);
        const max = parseFloat(this.opts.max_days);
        const hasMin = Number.isFinite(min) && min > 0;
        const hasMax = Number.isFinite(max) && max > 0;
        if (!hasMin && !hasMax) return true;
        if (!ctx.member) return false;

        const Member = db.getModel('loyalty.member', { user: { username: 'system', admin: true } });
        const m = await Member.findById(ctx.member);
        if (!m || !m.joined_at) return false;

        const joined = new Date(m.joined_at).getTime();
        const now = Date.now();
        const days = Math.floor((now - joined) / (24 * 60 * 60 * 1000));
        if (hasMin && days < min) return false;
        if (hasMax && days > max) return false;
        return true;
    }
}

module.exports = MemberTenureCondition;
