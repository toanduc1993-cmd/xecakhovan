const { BaseReward } = require('../base');

/**
 * opts:
 *  - per_amount: số tiền để đổi được points_per_step điểm (VND)
 *  - points_per_step: số điểm trên mỗi per_amount
 *  - field: 'total_cost' | 'total_amount' | 'total' — tên trường lấy giá trị đơn. Default 'total_cost'
 *  - max_points: nullable — cap số điểm tối đa/1 đơn
 */
class OrderValuePointsReward extends BaseReward {
    async calculate(ctx, db) {
        const per = parseFloat(this.opts.per_amount);
        const step = parseFloat(this.opts.points_per_step);
        if (!isFinite(per) || per <= 0) return 0;
        if (!isFinite(step) || step <= 0) return 0;
        const field = this.opts.field || 'total_cost';
        const value = ctx.order ? parseFloat(ctx.order[field] || 0) : 0;
        if (value <= 0) return 0;
        let points = Math.floor(value / per) * step;
        if (this.opts.max_points) {
            points = Math.min(points, parseFloat(this.opts.max_points));
        }
        return points;
    }
}

module.exports = OrderValuePointsReward;
