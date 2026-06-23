const { BaseCondition } = require('../base');

/**
 * Giới hạn giá trị điểm (min/max) cho mỗi lần tiêu điểm.
 *
 * opts:
 *  - min_points: số điểm tối thiểu mỗi lần (DECIMAL). Trống = không chặn dưới.
 *  - max_points: số điểm tối đa mỗi lần (DECIMAL). Trống = không chặn trên.
 *
 * ctx cần: amount_points (số điểm sẽ tiêu cho lần này).
 */
class PointsRangeCondition extends BaseCondition {
    async check(ctx, db) {
        const amount = parseFloat(ctx.amount_points);
        if (!Number.isFinite(amount)) return false;

        const min = parseFloat(this.opts.min_points);
        if (Number.isFinite(min) && amount < min) return false;

        const max = parseFloat(this.opts.max_points);
        if (Number.isFinite(max) && max > 0 && amount > max) return false;

        return true;
    }
}

module.exports = PointsRangeCondition;
