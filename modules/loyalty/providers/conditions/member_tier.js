const { BaseCondition } = require('../base');

class MemberTierCondition extends BaseCondition {
    async check(ctx, db) {
        const tiers = (this.opts.tiers || []).map(t => t.id || t).filter(Boolean);
        if (!tiers.length) return true;
        const Member = db.getModel('loyalty.member');
        const MemberTier = db.getModel('loyalty.member.tier');
        const m = await Member.first([
            ['owner', '=', ctx.owner],
            ['customer', '=', ctx.customer],
        ]);
        if (!m) return false;
        const mts = await MemberTier._search([
            ['member', '=', m.id],
        ]);
        return mts.some(mt => mt.tier && tiers.includes(mt.tier));
    }
}

module.exports = MemberTierCondition;
