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
        await mctx.fullContext(this.db, this.user, this.context); // enforce là member hợp lệ
        const Promo = this.db.getModel('sale.promo', this.context);
        const now = new Date();
        // Chương trình đang trong thời gian hiệu lực. (Lọc theo nhóm/khu vực chi tiết: GĐ sau khi
        // chốt schema điều kiện sale.promo cho kênh member.)
        return Promo.search([
            ['from_date', '<=', now],
        ], { orderBy: 'from_date DESC', limit: 50 });
    }
}

module.exports = BtMemberPromotion;
