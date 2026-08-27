const core = require('template-core');
const { Model } = core.models;
const auth = require('../auth');
const mctx = require('../lib/member_context');

/**
 * bt.member.loyalty — Facade ví điểm/loyalty cho App Member (BRD §4.10/4.11).
 * Owner sổ cái điểm là module `loyalty` (Hard Rule #9) — facade CHỈ đọc/forward, KHÔNG tự tính số
 * dư hay ghi ledger. MVP: xem ví + lịch sử + hạng. Đổi quà/redeem (ghi ledger) = GĐ2.
 * No own table.
 */
class BtMemberLoyalty extends Model {
    constructor(db) { super('loyalty_point_transaction', {}, db); }
    async init() {}
    async sync() {}

    permissions() {
        return {
            wallet: auth.MEMBER.id,
            history: auth.MEMBER.id,
            tier: auth.MEMBER.id,
        };
    }

    /**
     * Loại điểm của ví (point_type) — cấu hình qua setting, fallback bản ghi đầu tiên.
     *
     * Luôn loại trừ loại điểm XÉT HẠNG (kind='rank'): nó không tiêu được nên không phải ví.
     * Cả setting trỏ nhầm lẫn fallback theo id ASC đều có thể vớ phải nó.
     */
    async _default_point_type() {
        const PT = this.db.getModel('loyalty.point.type', this.context);
        const Setting = this.db.getModel('res.setting', this.context);
        const configured = await Setting.readInt('bt.member.point_type', 0);
        if (configured > 0) {
            const pt = await PT.first([['id', '=', configured]]);
            if (pt && pt.kind !== 'rank') return configured;
            this.log && this.log.warn({ point_type: configured },
                'bt.member.point_type trỏ vào loại điểm xét hạng — bỏ qua, dùng fallback');
        }
        const rows = await PT.search([['kind', '<>', 'rank']], { limit: 1, orderBy: 'id ASC' });
        return rows.length ? rows[0].id : null;
    }

    async _member_ctx() {
        const acc = await mctx.loadAccount(this.db, this.user.id, this.context);
        const { region } = await mctx.resolveActiveRegion(this.db, acc, this.context);
        const owner = region ? (await this.db.getModel('bt.region', this.context).findById(region.id)).storer_id : null;
        return { customer_id: acc.customer_id, owner };
    }

    /**
     * Ngữ cảnh admin cho các model loyalty (owner sổ cái). Member user KHÔNG có storer nên
     * base search scope `owner IN (my_storers)` = rỗng → không đọc được loyalty_member đã tồn tại
     * → ensure() lặp lại INSERT và vỡ unique (owner,customer). Isolation vẫn giữ: ta luôn lọc
     * theo (owner, customer_id) đã phân giải từ ngữ cảnh member.
     */
    _adminCtx() { return { ...(this.context || {}), user: { ...this.user, admin: true } }; }

    /** §4.10 — Số dư ví điểm khả dụng của member. body {} → { balance, point_type }. */
    async wallet() {
        const { customer_id, owner } = await this._member_ctx();
        const pointType = await this._default_point_type();
        if (!pointType) return { balance: 0, point_type: null, message: 'Chưa cấu hình loại điểm' };
        const ctx = this._adminCtx();
        const Member = this.db.getModel('loyalty.member', ctx);
        const member = await Member.ensure(owner, customer_id);
        const Tx = this.db.getModel('loyalty.point.transaction', ctx);
        const balance = await Tx.available_balance(member.id, pointType, { customerId: customer_id });
        return { balance, point_type: pointType, member_id: member.id };
    }

    /** §4.10 — Lịch sử tích/tiêu điểm. body [domain, {limit, offset}] → [tx...]. */
    async history(domains, opts) {
        const { customer_id, owner } = await this._member_ctx();
        const ctx = this._adminCtx();
        const Member = this.db.getModel('loyalty.member', ctx);
        const member = await Member.ensure(owner, customer_id);
        const Tx = this.db.getModel('loyalty.point.transaction', ctx);
        // Lọc theo loại điểm của ví: sau khi tách điểm tiêu dùng / xét hạng, mỗi đơn sinh
        // 2 giao dịch — không lọc thì lịch sử ví hiện mỗi đơn 2 dòng, khách đọc ra như
        // điểm bị nhân đôi.
        const pointType = await this._default_point_type();
        const dom = [['member', '=', member.id]];
        if (pointType) dom.push(['point_type', '=', pointType]);
        dom.push(...(Array.isArray(domains) ? domains : []));
        return Tx.search(dom, Object.assign({ orderBy: 'created_at DESC', limit: 20 }, opts || {}));
    }

    /** §4.11 — Hạng thành viên hiện tại (tên/mã thật). body {} → { tier: {tier_code, tier_name} | null }. */
    async tier() {
        const { customer_id, owner } = await this._member_ctx();
        const ctx = this._adminCtx();
        const Member = this.db.getModel('loyalty.member', ctx);
        const member = await Member.ensure(owner, customer_id);
        const MemberTier = this.db.getModel('loyalty.member.tier', ctx);
        let tier = null;
        try {
            const rows = await MemberTier.tiers_for_member(member.id);
            if (rows && rows.length) {
                const r = rows[0];
                tier = { tier_code: r.tier_code, tier_name: r.tier_name, tier_id: r.tier };
            }
        } catch (e) {
            this.log && this.log.warn({ err: e.message }, 'member tier lookup failed');
        }
        return { tier };
    }
}

module.exports = BtMemberLoyalty;
