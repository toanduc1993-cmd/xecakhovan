const core = require('template-core');
const { Model } = core.models;
const auth = require('../auth');
const mctx = require('../lib/member_context');

/**
 * bt.member.promotion — Facade chương trình khuyến mại cho App Member (BRD §4.5).
 * KM tự áp ở bước preview/tạo đơn (sale.promo). Model này chỉ LIỆT KÊ chương trình đang áp cho
 * member để hiển thị. Owner logic KM là sale.promo — facade chỉ đọc. No own table.
 */
class BtMemberPromotion extends Model {
    constructor(db) { super('sale_promo', {}, db); }
    async init() {}
    async sync() {}

    permissions() {
        return {
            list: auth.MEMBER.id,
        };
    }

    /**
     * PRM-01 — Danh sách chương trình KM đang hiệu lực áp cho member (theo nhóm/khu vực).
     * body {} → [promo...]. Delegate sale.promo (nếu có API liệt kê theo KH); MVP trả chương trình
     * đang chạy, App hiển thị điều kiện. Chi tiết áp cho từng đơn xem ở cart.preview.
     */
    async list() {
        const ctx = await mctx.fullContext(this.db, this.user, this.context); // enforce là member hợp lệ + owner
        // sale_promo có cột `owner` (storer) → base search sẽ ép scope owner IN (storer của user).
        // Member không phải storer-user → scope rỗng. Dùng ngữ cảnh admin + LỌC owner = storer khu vực
        // (isolation vẫn giữ: chỉ trả KM của đúng owner khu vực member đang xem).
        const adminCtx = { ...(this.context || {}), user: { ...this.user, admin: true } };
        const Promo = this.db.getModel('sale.promo', adminCtx);
        const now = new Date();
        // Chương trình đang hiệu lực: active, đã tới ngày bắt đầu, thuộc owner khu vực member.
        const rows = await Promo.search([
            ['owner', '=', ctx.owner_id],
            ['active', '=', true],
            ['effective_date', '<=', now],
        ], { orderBy: 'effective_date DESC', limit: 50 });
        // Loại chương trình đã hết hạn (expires_date < now); giữ bản ghi không đặt hạn (null).
        return rows.filter((r) => !r.expires_date || new Date(r.expires_date) >= now);
    }
}

module.exports = BtMemberPromotion;
