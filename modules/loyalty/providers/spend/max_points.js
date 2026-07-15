const { BaseReward } = require('../base');

/**
 * Giới hạn (cap) số điểm tối đa được tiêu mỗi lần — mức cố định.
 *
 * opts:
 *  - max_points: số điểm tối đa/lần. Trống/<0 = không giới hạn.
 *
 * Trả về cap (số). Infinity = không chặn.
 */
class MaxPointsLimit extends BaseReward {
    async calculate(ctx, db) {
        const max = parseFloat(this.opts.max_points);
        return Number.isFinite(max) && max >= 0 ? max : Infinity;
    }
}

module.exports = MaxPointsLimit;
