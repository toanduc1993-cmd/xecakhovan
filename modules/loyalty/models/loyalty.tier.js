const core = require('template-core');
const { DATATYPES, Model } = core.models;

const auth = require('../auth');
const { is_rank } = require('./const');

class LoyaltyTier extends Model {
    constructor(db) {
        super('loyalty_tier', {
            id:         { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            owner:      { datatype: DATATYPES.INTEGER, required: true,
                          relationship: { model: 'wh.storer', ondelete: 'CASCADE' },
                          label: 'Chủ hàng' },
            point_type: { datatype: DATATYPES.INTEGER, required: true,
                          relationship: { model: 'loyalty.point.type', ondelete: 'CASCADE' },
                          label: 'Loại điểm' },
            code:       { datatype: DATATYPES.SHORT_STRING, required: true, label: 'Mã' },
            name:       { datatype: DATATYPES.STRING, required: true, label: 'Tên' },
            min_points: { datatype: DATATYPES.DECIMAL, required: true, default: '0', label: 'Ngưỡng điểm' },
            benefits:   { datatype: DATATYPES.JSONB, label: 'Quyền lợi' },
            ordering:   { datatype: DATATYPES.SMALLINT, default: '0', label: 'Thứ tự' },
            deleted_at: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày xóa' },
        }, db);
        this._unique = ['owner', 'code'];
        this._query_search_fields = ['code', 'name'];
    }

    permissions() {
        return {
            read:   auth.VIEW.id,
            write:  auth.TIER_MANAGE.id,
            delete: auth.TIER_MANAGE.id,
        };
    }

    async write(args, options) {
        const StorerUser = this.db.getModel('wh.storer.user');
        if (!(await StorerUser.has_access(args.owner))) {
            throw new Error('Không có quyền với chủ hàng này');
        }
        // Bậc hạng chỉ gắn được vào loại điểm XÉT HẠNG. Chỉ chặn khi TẠO MỚI —
        // các ladder cũ (đang nằm trên loại điểm tiêu dùng) vẫn phải sửa được cho tới
        // khi script cutover chuyển chúng sang loại rank.
        if (!args.id && args.point_type) {
            const PointType = this.db.getModel('loyalty.point.type');
            const pt = await PointType.findById(args.point_type);
            if (!is_rank(pt)) {
                throw new Error('Bậc hạng chỉ gắn được vào loại điểm xét hạng');
            }
        }
        return super.write(args, options);
    }

    async remove(domains, options) {
        const records = await this._search(domains, {});
        const client = (options && options._client) || null;
        for (const r of records) {
            const opts = client ? { _client: client } : {};
            await this._write({ id: r.id, deleted_at: new Date() }, opts);
        }
        return { rowCount: records.length };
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

module.exports = LoyaltyTier;
