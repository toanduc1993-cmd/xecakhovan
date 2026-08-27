const core = require('template-core');
const { DATATYPES, Model } = core.models;

const auth = require('../auth');
const { POINT_KIND, is_rank } = require('./const');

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
            // Kiểu literal 'VARCHAR(10)' để khớp migration — SHORT_STRING là VARCHAR(50),
            // lệch kiểu sẽ khiến sync() phát ALTER COLUMN TYPE ở mỗi lần deploy.
            kind:          { datatype: 'VARCHAR(10)', required: true, default: "'spend'",
                             label: 'Phân loại' },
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

    /** Loại điểm đã phát sinh giao dịch chưa — dùng để khoá `kind`. */
    async _has_transactions(pointTypeId, client) {
        const pool = client || this.pool;
        const rs = await pool.query({
            text: 'SELECT 1 FROM loyalty_point_transaction WHERE point_type=$1 LIMIT 1',
            values: [pointTypeId],
        });
        return rs.rows.length > 0;
    }

    /**
     * Hai luật của loại điểm (spec tách điểm tiêu dùng / điểm xét hạng):
     *   1. kind='rank' ⇒ value_per_point phải rỗng — điểm xét hạng không tiêu được.
     *   2. Cấm đổi kind khi loại điểm đã có giao dịch — đổi kind là đổi ngữ nghĩa
     *      của toàn bộ sổ cái đã ghi.
     *
     * Phải merge với bản ghi hiện tại trước khi kiểm: nhánh update của Model._write chỉ
     * ghi các cột có trong args, mà UI thường gửi một phần ({id, name}) — không merge
     * thì luật im lặng không chạy.
     */
    async _assert_kind(args, options) {
        const client = (options && options._client) || null;
        let current = null;
        if (args.id) {
            const found = await this._search([['id', '=', args.id]], client ? { _client: client } : {});
            current = found.length ? found[0] : null;
        }

        const kind = args.kind !== undefined && args.kind !== null && args.kind !== ''
            ? args.kind
            : (current ? current.kind : POINT_KIND.SPEND);
        if (!Object.values(POINT_KIND).includes(kind)) {
            throw new Error('Phân loại điểm không hợp lệ: ' + kind);
        }

        if (current && kind !== current.kind && await this._has_transactions(current.id, client)) {
            throw new Error('Loại điểm đã phát sinh giao dịch — không thể đổi phân loại');
        }

        const vpp = args.value_per_point !== undefined
            ? args.value_per_point
            : (current ? current.value_per_point : null);
        const hasVpp = vpp !== null && vpp !== undefined && vpp !== '' && parseFloat(vpp) > 0;
        if (is_rank({ kind }) && hasVpp) {
            throw new Error('Điểm xét hạng không tiêu được — không được đặt giá trị quy đổi (VNĐ/điểm)');
        }

        args.kind = kind;
    }

    async write(args, options) {
        await this._assert_kind(args, options);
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
