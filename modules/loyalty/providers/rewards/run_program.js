const { BaseReward } = require('../base');

class RunProgramReward extends BaseReward {
    // calculate() không được gọi trực tiếp — engine.js xử lý run_program trước khi gọi calculate
    async calculate(ctx, db) { return 0; }
}

module.exports = RunProgramReward;
