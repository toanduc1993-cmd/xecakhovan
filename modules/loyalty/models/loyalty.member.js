const core = require('template-core');
const { DATATYPES, Model } = core.models;

const auth = require('../auth');

class LoyaltyMember extends Model {
    constructor(db) {
        super('loyalty_member', {
            id:        { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            owner:     { datatype: DATATYPES.INTEGER, required: true,
                         relationship: { model: 'wh.storer', ondelete: 'CASCADE' },
                         label: 'Chủ hàng' },
            customer:  { datatype: DATATYPES.INTEGER, required: true,
                         relationship: { model: 'wh.customer', ondelete: 'CASCADE' },
                         label: 'Khách hàng' },
            tier:      { datatype: DATATYPES.INTEGER,
                         relationship: { model: 'loyalty.tier', ondelete: 'SET NULL' },
                         label: 'Hạng' },
            joined_at: { datatype: DATATYPES.TIMESTAMPTZ, required: true, default: 'NOW()', label: 'Ngày tham gia' },
        }, db);
        this._unique = ['owner', 'customer'];
    }

    permissions() {
        return {
            read:   auth.MEMBER_VIEW.id,
            write:  auth.MANAGE.id,
            delete: auth.MANAGE.id,
        };
    }

    async ensure(owner, customer, opts = {}) {
        let m = await this.first([['owner', '=', owner], ['customer', '=', customer]], opts);
        if (!m) {
            try {
                const rs = await this._write({ owner, customer, joined_at: new Date() }, opts);
                m = await this.findById(rs.id, opts);
            } catch (e) {
                // unique constraint violation from concurrent insert — retry lookup
                if (e.code === '23505') {
                    m = await this.first([['owner', '=', owner], ['customer', '=', customer]], opts);
                }
                if (!m) throw e;
            }
        }
        return m;
    }

    async search(domains, opts) {
        if (!this._user_can(auth.ALL_STORER)) {
            const SU = this.db.getModel('wh.storer.user');
            const my = await SU.search([['party', '=', this.user.party_id]]);
            if (Array.isArray(domains)) {
                domains.unshift(['owner', 'IN', my.map(s => s.storer)]);
            }
        }
        return this._search(domains, opts, {});
    }
}

module.exports = LoyaltyMember;
