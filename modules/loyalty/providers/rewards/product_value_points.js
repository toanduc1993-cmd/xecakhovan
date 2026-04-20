const { BaseReward } = require('../base');

/**
 * opts:
 *  - products: [{id}] — danh sách sản phẩm được tính
 *  - per_amount: số tiền để đổi được points_per_step điểm
 *  - points_per_step: số điểm mỗi per_amount
 *  - include_discount: bool — trừ discount/discount_rate khi tính giá trị line (default false)
 */
class ProductValuePointsReward extends BaseReward {
    async calculate(ctx, db) {
        const ids = (this.opts.products || []).map(p => Number(p.id || p)).filter(Boolean);
        if (!ids.length) return 0;
        const per = parseFloat(this.opts.per_amount);
        const step = parseFloat(this.opts.points_per_step);
        if (!isFinite(per) || per <= 0) return 0;
        if (!isFinite(step) || step <= 0) return 0;
        if (!ctx.lines || !ctx.lines.length) return 0;

        let total = 0;
        for (const l of ctx.lines) {
            if (!ids.includes(l.product)) continue;
            let lineValue = parseFloat(l.price || 0) * parseFloat(l.quantity || 0);
            if (this.opts.include_discount) {
                const discount = parseFloat(l.discount || 0) * parseFloat(l.quantity || 0);
                const discountRate = parseFloat(l.discount_rate || 0);
                lineValue = lineValue - discount - (lineValue * discountRate / 100);
            }
            total += Math.max(0, lineValue);
        }
        if (total <= 0) return 0;
        return Math.floor(total / per) * step;
    }
}

module.exports = ProductValuePointsReward;
