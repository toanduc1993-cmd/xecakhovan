const { BaseReward } = require('../base');

/**
 * Tính điểm theo tổng giá trị sản phẩm combo (product.is_combo = true) trong đơn hàng.
 * opts:
 *  - per_amount: số tiền để đổi được points_per_step điểm
 *  - points_per_step: số điểm mỗi per_amount
 *  - include_discount: bool — trừ discount khi tính giá trị line (default false)
 *  - max_points: giới hạn điểm tối đa (null = không giới hạn)
 */
class ComboValuePointsReward extends BaseReward {
    async calculate(ctx, db) {
        const per  = parseFloat(this.opts.per_amount);
        const step = parseFloat(this.opts.points_per_step);
        if (!isFinite(per) || per <= 0) return 0;
        if (!isFinite(step) || step <= 0) return 0;
        if (!ctx.lines || !ctx.lines.length) return 0;

        const productIds = [...new Set(ctx.lines.map(l => l.product).filter(Boolean))];
        if (!productIds.length) return 0;

        const Product = db.getModel('product');
        const products = await Product.search([['id', 'IN', productIds]]);
        const comboSet = new Set(products.filter(p => p.is_combo).map(p => p.id));
        if (!comboSet.size) return 0;

        let total = 0;
        for (const l of ctx.lines) {
            if (!comboSet.has(l.product)) continue;
            let lineValue = parseFloat(l.price || 0) * parseFloat(l.quantity || 0);
            if (this.opts.include_discount) {
                const discount     = parseFloat(l.discount || 0) * parseFloat(l.quantity || 0);
                const discountRate = parseFloat(l.discount_rate || 0);
                lineValue = lineValue - discount - (lineValue * discountRate / 100);
            }
            total += Math.max(0, lineValue);
        }
        if (total <= 0) return 0;

        let pts = Math.floor(total / per) * step;

        const maxPts = parseFloat(this.opts.max_points);
        if (isFinite(maxPts) && maxPts > 0) pts = Math.min(pts, maxPts);

        return pts;
    }
}

module.exports = ComboValuePointsReward;
