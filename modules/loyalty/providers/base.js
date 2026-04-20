class BaseProvider {
    constructor(config) {
        this.opts = config || {};
    }
}

class BaseCondition extends BaseProvider {
    async check(ctx, db) { return true; }
}

class BaseReward extends BaseProvider {
    async calculate(ctx, db) { return 0; }
}

class BaseTrigger extends BaseProvider {
}

module.exports = {
    BaseProvider,
    BaseCondition,
    BaseReward,
    BaseTrigger,
};
