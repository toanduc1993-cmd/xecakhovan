const { BaseReward } = require('../base');

class FixedPointsReward extends BaseReward {
    async calculate(ctx, db) {
        const points = parseFloat(this.opts.points);
        if (!isFinite(points) || points <= 0) return 0;
        return points;
    }
}

module.exports = FixedPointsReward;
