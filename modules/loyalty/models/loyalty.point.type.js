const core = require('template-core');
const { DATATYPES, Model } = core.models;

const auth = require('../auth');

class LoyaltyPointType extends Model {
    constructor(db) {
        super('loyalty_point_type', {
            id:          { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            owner:       { datatype: DATATYPES.INTEGER,
                           relationship: { model: 'wh.storer', ondelete: 'CASCADE' },
                           label: 'Chủ hàng (NULL = global)' },
            code:        { datatype: DATATYPES.SHORT_STRING, required: true, label: 'Mã' },
            name:        { datatype: DATATYPES.STRING, required: true, label: 'Tên' },
            description: { datatype: DATATYPES.TEXT, label: 'Mô tả' },
            active:        { datatype: DATATYPES.BOOLEAN, required: true, default: 'true', label: 'Áp dụng' },
            value_per_point: { datatype: DATATYPES.DECIMAL, label: 'Giá trị quy đổi (VNĐ/điểm)' },
        }, db);
        this._query_search_fields = ['code', 'name'];
    }

    permissions() {
        return {
            read:   auth.VIEW.id,
            write:  auth.POINT_TYPE.id,
            delete: auth.POINT_TYPE.id,
        };
    }

    async init() {
        await super.init();
        await this._post_schema();
    }

    async sync() {
        await super.sync();
        await this._post_schema();
    }

    async _post_schema() {
        await this.pool.query(
            `CREATE UNIQUE INDEX IF NOT EXISTS idx_loyalty_point_type_owner_code
                 ON ${this.tableName} (COALESCE(owner, 0), code)`
        );
    }

    _is_global(record) {
        return record.owner == null;
    }

    async write(args, options) {
        const isGlobal = args.owner == null || args.owner === '' || args.owner === 0;
        if (isGlobal) {
            args.owner = null;
            if (!this._user_can(auth.ALL_STORER)) {
                throw new Error('Chỉ admin hệ thống mới tạo/sửa loại điểm global');
            }
        } else {
            const StorerUser = this.db.getModel('wh.storer.user');
            if (!(await StorerUser.has_access(args.owner))) {
                throw new Error('Không có quyền với chủ hàng này');
            }
        }
        return super.write(args, options);
    }

    async remove(domains, options) {
        const existing = await this._search(domains, {});
        for (const record of existing) {
            if (this._is_global(record) && !this._user_can(auth.ALL_STORER)) {
                throw new Error('Chỉ admin hệ thống mới xóa loại điểm global');
            }
        }
        return super.remove(domains, options);
    }

    async search(domains, opts) {
        if (!this._user_can(auth.ALL_STORER)) {
            const SU = this.db.getModel('wh.storer.user');
            const my = await SU.search([['party', '=', this.user.party_id]]);
            const storers = my.map(s => s.storer);
            if (Array.isArray(domains)) {
                domains.unshift('|', ['owner', '=', 'NULL'], ['owner', 'IN', storers]);
            }
        }
        return this._search(domains, opts, {});
    }
}

module.exports = LoyaltyPointType;
