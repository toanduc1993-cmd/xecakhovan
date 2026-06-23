const core = require('template-core');
const { DATATYPES, Model } = core.models;

const auth = require('../auth');

class LoyaltyRewardItem extends Model {
    constructor(db) {
        super('loyalty_reward_item', {
            id:          { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            owner:       { datatype: DATATYPES.INTEGER, required: true,
                           relationship: { model: 'wh.storer', ondelete: 'CASCADE' },
                           label: 'Chủ hàng' },
            point_type:  { datatype: DATATYPES.INTEGER, required: true,
                           relationship: { model: 'loyalty.point.type', ondelete: 'RESTRICT' },
                           label: 'Loại điểm' },
            product:     { datatype: DATATYPES.INTEGER, required: true,
                           relationship: { model: 'product', ondelete: 'RESTRICT' },
                           label: 'Sản phẩm' },
            unit:        { datatype: DATATYPES.INTEGER,
                           relationship: { model: 'res.unit', ondelete: 'RESTRICT' },
                           label: 'Đơn vị tính' },
            quantity:    { datatype: DATATYPES.DECIMAL, required: true, default: '1', label: 'Số lượng' },
            point_cost:  { datatype: DATATYPES.DECIMAL, required: true, label: 'Số điểm đổi' },
            active:      { datatype: DATATYPES.BOOLEAN, required: true, default: 'true', label: 'Áp dụng' },
            ordering:    { datatype: DATATYPES.SMALLINT, default: '0', label: 'Thứ tự' },
            notes:       { datatype: DATATYPES.STRING, label: 'Ghi chú' },
            deleted_at:  { datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày xóa' },
        }, db);
        this._query_search_fields = ['notes'];
    }

    permissions() {
        return {
            read:   auth.VIEW.id,
            write:  auth.REWARD_MANAGE.id,
            delete: auth.REWARD_MANAGE.id,
        };
    }

    async write(args, options) {
        const StorerUser = this.db.getModel('wh.storer.user');
        if (!(await StorerUser.has_access(args.owner))) {
            throw new Error('Không có quyền với chủ hàng này');
        }
        if (!(parseFloat(args.point_cost) > 0)) {
            throw new Error('Số điểm đổi phải lớn hơn 0');
        }
        if (!(parseFloat(args.quantity) > 0)) {
            throw new Error('Số lượng phải lớn hơn 0');
        }
        return super.write(args, options);
    }

    async remove(domains, options) {
        const records = await this._search(domains, {});
        const client = (options && options._client) || null;
        for (const r of records) {
            const opts = client ? { _client: client } : {};
            await this._write({ id: r.id, deleted_at: new Date(), active: false }, opts);
        }
        return records.length;
    }

    async search(domains, opts) {
        if (!this._user_can(auth.ALL_STORER)) {
            const SU = this.db.getModel('wh.storer.user');
            const my = await SU.search([['party', '=', this.user.party_id]]);
            if (Array.isArray(domains)) {
                domains.unshift(['owner', 'IN', my.map(s => s.storer)]);
            }
        }
        if (Array.isArray(domains)) {
            domains.unshift(['deleted_at', '=', 'NULL']);
        }
        return this._search(domains, opts, {});
    }
}

module.exports = LoyaltyRewardItem;
