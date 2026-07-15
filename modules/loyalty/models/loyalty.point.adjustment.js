const core = require('template-core');
const { DATATYPES, Model } = core.models;

const auth = require('../auth');
const ledger = require('../lib/ledger');
const { REASONS, PAYMENT_STATUS } = require('./const');

/**
 * Service model (KHÔNG có bảng riêng) cho điều chỉnh điểm thủ công + import.
 *
 * Mọi ghi nhận điểm đi qua lib/ledger.js#award_points (append-only ledger, FEFO,
 * recompute tier) với reason = MANUAL_ADJUST, matures_at = null (khả dụng ngay).
 *
 * Hai đường vào:
 *   - adjust(args)   ← RPC EXECUTE từ modal "Điều chỉnh điểm" (ids đã biết).
 *   - _import(row)   ← luồng common-import (Excel, định danh theo mã).
 */
class LoyaltyPointAdjustment extends Model {
    constructor(db) {
        super('loyalty_point_adjustment', {
            // Schema khai báo cho importable_fields/sample; KHÔNG tạo bảng thật.
            owner_code:      { datatype: DATATYPES.SHORT_STRING, required: true,  label: 'Mã chủ hàng' },
            customer_code:   { datatype: DATATYPES.SHORT_STRING, required: true,  label: 'Mã khách hàng' },
            point_type_code: { datatype: DATATYPES.SHORT_STRING, required: true,  label: 'Mã loại điểm' },
            points:          { datatype: DATATYPES.DECIMAL,      required: true,  label: 'Điểm (+/-)' },
            note:            { datatype: DATATYPES.STRING,       required: false, label: 'Ghi chú' },
            expires_at:      { datatype: DATATYPES.TIMESTAMPTZ,  required: false, label: 'Ngày hết hạn (tuỳ chọn)' },
        }, db);
    }

    permissions() {
        return {
            read:   auth.MEMBER_VIEW.id,
            write:  auth.ADJUST.id,
            import: auth.ADJUST.id,
            adjust: auth.ADJUST.id,
            delete: false,
        };
    }

    // Tableless: bỏ qua mọi thao tác schema.
    async init() {}
    async sync() {}
    async _drop() {}
    async write() { throw new Error('Dùng adjust()/import thay cho write trực tiếp'); }

    // Cho luồng export "tải file mẫu" của system:import (không có dữ liệu thật).
    async search() { return []; }
    async count() { return 0; }

    importable_fields() {
        return this.columns
            .filter(c => this.fields[c].importable !== false && !this.fields[c].computed)
            .map(c => ({
                field: c,
                label: this.fields[c].label || c,
                required: this.fields[c].required === true,
            }));
    }

    /**
     * Điều chỉnh điểm thủ công theo ids đã biết (gọi từ UI).
     * @returns {Promise<{id, points, balance_after, member, point_type}>}
     */
    async adjust({ owner, customer, point_type, points, note, expires_at } = {}) {
        owner = parseInt(owner);
        customer = parseInt(customer);
        point_type = parseInt(point_type);
        if (!owner || !customer || !point_type) {
            throw new Error('Thiếu chủ hàng, khách hàng hoặc loại điểm');
        }
        await this._assert_owner_access(owner);
        await this._assert_point_type(point_type, owner);
        return this._award({ owner, customer, point_type, points, note, expires_at });
    }

    /**
     * Một dòng import từ Excel — định danh theo mã.
     */
    async _import(row = {}) {
        const owner = await this._resolve_owner(row.owner_code);
        const customer = await this._resolve_by_code('wh.customer', row.customer_code, 'khách hàng');
        await this._assert_owner_access(owner.id);
        const point_type = await this._resolve_point_type(row.point_type_code, owner.id);
        return this._award({
            owner: owner.id,
            customer: customer.id,
            point_type: point_type.id,
            points: row.points,
            note: row.note,
            expires_at: row.expires_at,
        });
    }

    // --- internal ---------------------------------------------------------

    async _award({ owner, customer, point_type, points, note, expires_at }) {
        const pts = Number(points);
        if (!Number.isFinite(pts) || pts === 0) {
            throw new Error('Điểm điều chỉnh phải là số khác 0');
        }
        let expires = null;
        if (expires_at) {
            expires = expires_at instanceof Date ? expires_at : new Date(expires_at);
            if (isNaN(expires.getTime())) throw new Error('Ngày hết hạn không hợp lệ');
        }
        const tx = await ledger.award_points(this.db, {
            owner,
            customer,
            point_type,
            points: pts,
            reason: REASONS.MANUAL_ADJUST,
            payment_status: PAYMENT_STATUS.PAID,
            matures_at: null,
            expires_at: expires,
            meta: {
                manual: true,
                by: this.user ? this.user.username : null,
                note: note || null,
            },
        });
        if (!tx) throw new Error('Không ghi nhận được điều chỉnh');
        return tx;
    }

    async _assert_owner_access(owner) {
        const StorerUser = this.db.getModel('wh.storer.user', { user: this.user });
        if (!(await StorerUser.has_access(owner))) {
            throw new Error('Không có quyền với chủ hàng này');
        }
    }

    async _assert_point_type(pointTypeId, owner) {
        const PointType = this.db.getModel('loyalty.point.type', { user: this.user });
        const pt = await PointType.first([['id', '=', pointTypeId]]);
        if (!pt) throw new Error('Loại điểm không tồn tại');
        if (pt.owner != null && pt.owner !== owner) {
            throw new Error('Loại điểm không thuộc chủ hàng này');
        }
        return pt;
    }

    async _resolve_owner(code) {
        if (!code) throw new Error('Thiếu mã chủ hàng');
        return this._resolve_by_code('wh.storer', code, 'chủ hàng');
    }

    async _resolve_by_code(model, code, label) {
        if (code == null || `${code}`.trim() === '') {
            throw new Error(`Thiếu mã ${label}`);
        }
        const M = this.db.getModel(model, { user: this.user });
        const rec = await M.first([['code', '=', `${code}`.trim()]]);
        if (!rec) throw new Error(`Không tìm thấy ${label} mã "${code}"`);
        return rec;
    }

    async _resolve_point_type(code, owner) {
        if (code == null || `${code}`.trim() === '') {
            throw new Error('Thiếu mã loại điểm');
        }
        const PointType = this.db.getModel('loyalty.point.type', { user: this.user });
        const matches = await PointType._search([
            ['code', '=', `${code}`.trim()],
            '|', ['owner', '=', owner], ['owner', '=', 'NULL'],
        ], {});
        if (!matches.length) throw new Error(`Không tìm thấy loại điểm mã "${code}"`);
        // Ưu tiên loại điểm của chủ hàng, fallback global (owner IS NULL).
        return matches.find(m => m.owner === owner) || matches.find(m => m.owner == null) || matches[0];
    }
}

module.exports = LoyaltyPointAdjustment;
