const { BaseCondition } = require('../base');

class ProductCondition extends BaseCondition {
    async check(ctx, db) {
        const ids = (this.opts.products || []).map(p => p.id || p).filter(Boolean);
        if (!ids.length) return true;
        if (!ctx.lines || !ctx.lines.length) return false;
        return ctx.lines.some(l => ids.includes(l.product));
    }
}

module.exports = ProductCondition;
