const { BaseReward } = require('../base');

/**
 * Giới hạn (cap) số điểm tối đa được tiêu mỗi lần THEO HẠNG thành viên.
 * VD: Vàng = 100 điểm/lần, Bạc = 80 điểm/lần.
 *
 * opts:
 *  - by_tier: [{ tier: {id, name} | <tierId>, max_points: <số> }, ...]
 *  - default_max_points: cap cho hạng không khai báo trong by_tier (trống = không chặn).
 *
 * ctx cần: owner, customer, point_type, (member). Trả về cap (số); Infinity = không chặn.
 */
class TierMaxPointsLimit extends BaseReward {
    async calculate(ctx, db) {
        const byTier = Array.isArray(this.opts.by_tier) ? this.opts.by_tier : [];
        const def = parseFloat(this.opts.default_max_points);
        const fallback = Number.isFinite(def) && def >= 0 ? def : Infinity;

        // xác định hạng hiện tại của member theo point_type
        let memberId = ctx.member;
        if (!memberId) {
            const Member = db.getModel('loyalty.member');
            const m = await Member.first([['owner', '=', ctx.owner], ['customer', '=', ctx.customer]]);
            memberId = m && m.id;
        }
        if (!memberId) return fallback;

        const MemberTier = db.getModel('loyalty.member.tier');
        const mt = await MemberTier.first([['member', '=', memberId], ['point_type', '=', ctx.point_type]]);
        const tierId = mt && mt.tier;
        if (tierId == null) return fallback;

        const entry = byTier.find(e => {
            const id = (e && e.tier && e.tier.id != null) ? e.tier.id : (e ? e.tier : null);
            return id != null && id == tierId;
        });
        if (entry) {
            const cap = parseFloat(entry.max_points);
            if (Number.isFinite(cap) && cap >= 0) return cap;
        }
        return fallback;
    }
}

module.exports = TierMaxPointsLimit;
