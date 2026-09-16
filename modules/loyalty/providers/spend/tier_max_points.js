const { BaseReward } = require('../base');

/**
 * Giới hạn (cap) số điểm tối đa được tiêu mỗi lần THEO HẠNG thành viên.
 * VD: Vàng = 100 điểm/lần, Bạc = 80 điểm/lần.
 *
 * opts:
 *  - by_tier: [{ tier: {id, name} | <tierId>, max_points: <số> }, ...]
 *  - default_max_points: cap cho hạng không khai báo trong by_tier (trống = không chặn).
 *
 * ctx cần: owner, customer, (member). Trả về cap (số); Infinity = không chặn.
 *
 * KHÔNG tra hạng theo ctx.point_type: khi tiêu điểm thì đó là loại điểm TIÊU DÙNG, còn hạng
 * nằm ở loại điểm XÉT HẠNG — lọc theo point_type sẽ luôn rơi về fallback và chính sách mất
 * tác dụng trong im lặng. Cũng không tra "loại điểm xét hạng" chung chung: khách có thể có
 * hạng ở nhiều loại điểm xét hạng khác nhau, không xác định được lấy hạng nào.
 *
 * Cách đúng: so khớp theo TIER ID. Mỗi loyalty_tier thuộc đúng 1 point_type và id là SERIAL
 * PK duy nhất toàn hệ thống, nên config by_tier[] đã tự định danh loại điểm rồi.
 * Khớp nhiều dòng (hạng ở nhiều loại điểm) → lấy min, nhất quán với lib/spend.js#_compute_cap.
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
        const mts = await MemberTier._search([['member', '=', memberId]]);
        const current = new Set(mts.filter(m => m.tier != null).map(m => m.tier));
        if (!current.size) return fallback;

        const entryTierId = (e) => (e && e.tier && e.tier.id != null) ? e.tier.id : (e ? e.tier : null);
        // Lọc TRƯỚC khi check length: nếu khớp dòng nào đó nhưng max_points không hợp lệ thì
        // phải rơi về fallback, không phải Math.min() = Infinity (= không chặn gì cả).
        const caps = byTier
            .filter(e => {
                const id = entryTierId(e);
                return id != null && current.has(Number(id));
            })
            .map(e => parseFloat(e.max_points))
            .filter(c => Number.isFinite(c) && c >= 0);

        return caps.length ? Math.min(...caps) : fallback;
    }
}

module.exports = TierMaxPointsLimit;
