const { BaseReward } = require('../base');

/**
 * Giới hạn (cap) số điểm tiêu theo % giá trị đơn hàng.
 * VD: tối đa 50% giá trị đơn → cap = floor(order_total × 50% / value_per_point).
 *
 * opts:
 *  - percent: % giá trị đơn tối đa được trừ bằng điểm (0-100). Trống/<=0 = không giới hạn.
 *
 * ctx cần: order_total (giá trị đơn), value_per_point (hoặc point_type để tra). Không có
 * đơn (vd đổi quà) → trả Infinity (không chặn). Trả về cap theo ĐIỂM.
 */
class OrderValuePercentLimit extends BaseReward {
    async calculate(ctx, db) {
        const pct = parseFloat(this.opts.percent);
        if (!(pct > 0)) return Infinity;

        const base = parseFloat(ctx.order_total);
        if (!Number.isFinite(base) || base <= 0) return Infinity; // không gắn với đơn → bỏ qua

        let vpp = parseFloat(ctx.value_per_point);
        if (!(vpp > 0)) {
            const PointType = db.getModel('loyalty.point.type');
            const pt = ctx.point_type ? await PointType.findById(ctx.point_type) : null;
            vpp = pt ? parseFloat(pt.value_per_point) : 0;
        }
        if (!(vpp > 0)) return Infinity;

        const maxMoney = base * pct / 100;
        return Math.floor(maxMoney / vpp); // cap theo điểm
    }
}

module.exports = OrderValuePercentLimit;
