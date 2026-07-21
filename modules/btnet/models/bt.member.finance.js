const core = require('template-core');
const { Model } = core.models;
const auth = require('../auth');
const mctx = require('../lib/member_context');

/**
 * bt.member.finance — Facade công nợ cho App Member (BRD §4.7). MVP: XEM công nợ & hạn mức.
 * Thanh toán online + HĐĐT = GĐ2. Owner số liệu là accounting/liabilities — facade chỉ đọc.
 * No own table (đọc view vw_acc_customer qua lia.customer).
 */
class BtMemberFinance extends Model {
    constructor(db) { super('vw_acc_customer', {}, db); }
    async init() {}
    async sync() {}

    permissions() {
        return {
            summary: auth.MEMBER.id,
            debts: auth.MEMBER.id,
        };
    }

    async _member_owner() {
        const acc = await mctx.loadAccount(this.db, this.user.id, this.context);
        const { region } = await mctx.resolveActiveRegion(this.db, acc, this.context);
        const owner = region ? (await this.db.getModel('bt.region', this.context).findById(region.id)).storer_id : null;
        return { customer_id: acc.customer_id, owner };
    }

    /** §4.7 — Công nợ & hạn mức tổng quan của member. body {} → {...}. */
    async summary() {
        const { customer_id, owner } = await this._member_owner();
        const Lia = this.db.getModel('lia.customer', this.context);
        // lia.customer.liabilities() trả { liabilities: <công nợ>, balance: <tiền trả trước chưa dùng> }.
        // Thêm alias `amount` = công nợ để client đọc rõ ràng (tránh nhầm với `balance`).
        const raw = await Lia.liabilities(customer_id, owner);
        const amount = (raw && raw.liabilities) || 0;
        return { customer_id, owner, liabilities: Object.assign({ amount }, raw) };
    }

    /** §4.7 — Chi tiết công nợ (alias summary ở MVP; chi tiết theo hóa đơn mở rộng sau). */
    async debts() {
        return this.summary();
    }
}

module.exports = BtMemberFinance;
