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

    /** Loại điểm mặc định (point_type) — cấu hình qua setting, fallback bản ghi đầu tiên. */
    async _default_point_type() {
        const Setting = this.db.getModel('res.setting', this.context);
        const configured = await Setting.readInt('bt.member.point_type', 0);
        if (configured > 0) return configured;
        const PT = this.db.getModel('loyalty.point.type', this.context);
        const rows = await PT.search([], { limit: 1, orderBy: 'id ASC' });
        return rows.length ? rows[0].id : null;
    }

    async _member_ctx() {
        const acc = await mctx.loadAccount(this.db, this.user.id, this.context);
        const { region } = await mctx.resolveActiveRegion(this.db, acc, this.context);
        const owner = region ? (await this.db.getModel('bt.region', this.context).findById(region.id)).storer_id : null;
        return { customer_id: acc.customer_id, owner };
    }

    /** §4.10 — Số dư ví điểm khả dụng của member. body {} → { balance, point_type }. */
    async wallet() {
        const { customer_id, owner } = await this._member_ctx();
        const pointType = await this._default_point_type();
        if (!pointType) return { balance: 0, point_type: null, message: 'Chưa cấu hình loại điểm' };
        const Member = this.db.getModel('loyalty.member', this.context);
        const member = await Member.ensure(owner, customer_id);
        const Tx = this.db.getModel('loyalty.point.transaction', this.context);
        const balance = await Tx.available_balance(member.id, pointType, { customerId: customer_id });
        return { balance, point_type: pointType, member_id: member.id };
    }

    /** §4.10 — Lịch sử tích/tiêu điểm. body [domain, {limit, offset}] → [tx...]. */
    async history(domains, opts) {
        const { customer_id, owner } = await this._member_ctx();
        const Member = this.db.getModel('loyalty.member', this.context);
        const member = await Member.ensure(owner, customer_id);
        const Tx = this.db.getModel('loyalty.point.transaction', this.context);
        const dom = [['member_id', '=', member.id]].concat(Array.isArray(domains) ? domains : []);
        return Tx.search(dom, Object.assign({ orderBy: 'created_at DESC', limit: 20 }, opts || {}));
    }

    /** §4.11 — Hạng thành viên hiện tại. body {} → { tier } (facade loyalty.member.tier). */
    async tier() {
        const { customer_id, owner } = await this._member_ctx();
        const Member = this.db.getModel('loyalty.member', this.context);
        const member = await Member.ensure(owner, customer_id);
        const MemberTier = this.db.getModel('loyalty.member.tier', this.context);
        const rows = await MemberTier.search([['member_id', '=', member.id]], { orderBy: 'created_at DESC', limit: 1 });
        return { tier: rows.length ? rows[0] : null };
    }
}

module.exports = BtMemberLoyalty;
