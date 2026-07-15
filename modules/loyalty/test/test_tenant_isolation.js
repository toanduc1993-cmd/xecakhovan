const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const RewardItem = require('../models/loyalty.reward.item');
const SpendPolicy = require('../models/loyalty.spend.policy');
const Redemption = require('../models/loyalty.redemption');

/**
 * Mock db đủ để khởi tạo Model + chạy search():
 *  - getModel('wh.storer.user') trả storer của party hiện tại.
 *  - các relationship model khác throw khi construct (được catch & bỏ qua).
 */
function mockDb(myStorers = [7, 9]) {
    return {
        pool: {},
        app: {
            logger: { info() {}, warn() {}, error() {} },
            getContext: () => null,
        },
        getModel: (name) => {
            if (name === 'wh.storer.user') {
                return { search: async () => myStorers.map(s => ({ storer: s })) };
            }
            throw new Error('relationship model not registered: ' + name);
        },
    };
}

function build(ModelClass, { canAllStorer, partyId = 42, myStorers = [7, 9] } = {}) {
    const m = new ModelClass(mockDb(myStorers));
    m.context = { user: { party_id: partyId } };
    m._user_can = () => !!canAllStorer; // ALL_STORER?
    let captured = null;
    m._search = async (domains) => { captured = domains; return []; };
    return { m, getCaptured: () => captured };
}

function hasOwnerFilter(domains, storers) {
    return domains.some(d => Array.isArray(d) && d[0] === 'owner' && d[1] === 'IN'
        && JSON.stringify(d[2]) === JSON.stringify(storers));
}

describe('[Tenant isolation] loyalty.reward.item', () => {
    it('should inject owner IN (my storers) when user lacks ALL_STORER', async () => {
        const { m, getCaptured } = build(RewardItem, { canAllStorer: false, myStorers: [7, 9] });
        await m.search([['active', '=', true]], {});
        const d = getCaptured();
        assert.ok(hasOwnerFilter(d, [7, 9]), 'must filter owner to my storers');
        assert.ok(d.some(x => x[0] === 'deleted_at'), 'must filter soft-deleted');
    });

    it('should NOT inject owner filter for ALL_STORER user', async () => {
        const { m, getCaptured } = build(RewardItem, { canAllStorer: true });
        await m.search([['active', '=', true]], {});
        const d = getCaptured();
        assert.ok(!d.some(x => x[0] === 'owner' && x[1] === 'IN'), 'no owner restriction for admin');
    });
});

describe('[Tenant isolation] loyalty.spend.policy', () => {
    it('should inject owner IN (my storers) when user lacks ALL_STORER', async () => {
        const { m, getCaptured } = build(SpendPolicy, { canAllStorer: false, myStorers: [3] });
        await m.search([], {});
        assert.ok(hasOwnerFilter(getCaptured(), [3]));
    });
});

describe('[Tenant isolation] loyalty.redemption', () => {
    it('should inject owner IN (my storers) when user lacks ALL_STORER', async () => {
        const { m, getCaptured } = build(Redemption, { canAllStorer: false, myStorers: [7, 9] });
        await m.search([['status', '=', 'done']], {});
        assert.ok(hasOwnerFilter(getCaptured(), [7, 9]));
    });

    it('tenant A storers (7,9) cannot match tenant B storer (99)', async () => {
        const { m, getCaptured } = build(Redemption, { canAllStorer: false, myStorers: [7, 9] });
        await m.search([], {});
        const ownerFilter = getCaptured().find(d => d[0] === 'owner' && d[1] === 'IN');
        assert.ok(ownerFilter && !ownerFilter[2].includes(99), 'must not include other tenant storer');
    });
});
