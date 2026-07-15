const core = require('template-core');
const { DATATYPES, Model } = core.models;

const auth = require('../auth');
const redeemSvc = require('../lib/redeem');
const orderPaymentSvc = require('../lib/order_payment');

class LoyaltyRedemption extends Model {
    constructor(db) {
        super('loyalty_redemption', {
            id:          { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            owner:       { datatype: DATATYPES.INTEGER, required: true,
                           relationship: { model: 'wh.storer', ondelete: 'CASCADE' },
                           label: 'Chủ hàng' },
            member:      { datatype: DATATYPES.INTEGER, required: true,
                           relationship: { model: 'loyalty.member', ondelete: 'CASCADE' },
                           label: 'Thành viên' },
            customer:    { datatype: DATATYPES.INTEGER, required: true,
                           relationship: { model: 'wh.customer', ondelete: 'CASCADE' },
                           label: 'Khách hàng' },
            point_type:  { datatype: DATATYPES.INTEGER, required: true,
                           relationship: { model: 'loyalty.point.type', ondelete: 'RESTRICT' },
                           label: 'Loại điểm' },
            reward_item: { datatype: DATATYPES.INTEGER,
                           relationship: { model: 'loyalty.reward.item', ondelete: 'SET NULL' },
                           label: 'Quà đổi' },
            product:     { datatype: DATATYPES.INTEGER,
                           relationship: { model: 'product', ondelete: 'SET NULL' },
                           label: 'Sản phẩm' },
            quantity:    { datatype: DATATYPES.DECIMAL, label: 'Số lượng' },
            point_cost:  { datatype: DATATYPES.DECIMAL, required: true, label: 'Số điểm đã tiêu' },
            gift_value:  { datatype: DATATYPES.DECIMAL, label: 'Giá trị quà' },
            point_tx:    { datatype: DATATYPES.BIGINT,
                           relationship: { model: 'loyalty.point.transaction', ondelete: 'SET NULL' },
                           label: 'Giao dịch điểm' },
            sale_order:  { datatype: DATATYPES.INTEGER,
                           relationship: { model: 'sale.order', ondelete: 'SET NULL' },
                           label: 'Đơn hàng' },
            policy:      { datatype: DATATYPES.INTEGER,
                           relationship: { model: 'loyalty.spend.policy', ondelete: 'SET NULL' },
                           label: 'Chính sách' },
            status:      { datatype: DATATYPES.SHORT_STRING, required: true, default: "'done'", label: 'Trạng thái' },
            mode:        { datatype: DATATYPES.SHORT_STRING, required: true, default: "'redeem'", label: 'Hình thức' },
            created_by:  { datatype: DATATYPES.SHORT_STRING, label: 'Người tạo' },
            meta:        { datatype: DATATYPES.JSONB, label: 'Meta' },
        }, db);
    }

    permissions() {
        return {
            read:                 auth.MEMBER_VIEW.id,
            write:                false,
            delete:               false,
            redeem:               auth.REDEEM.id,
            available_items:      auth.VIEW.id,
            preview:              auth.VIEW.id,
            customer_balances:    auth.VIEW.id,
            order_payments:       auth.MEMBER_VIEW.id,
            apply_order_payment:  auth.ORDER_PAYMENT.id,
            refund_order_payment: auth.ORDER_PAYMENT.id,
        };
    }

    /** Danh mục quà khả dụng + số dư của khách hàng. */
    async available_items(args = {}) {
        return redeemSvc.available_items(this, args);
    }

    /** Tính trước chi phí điểm/giá trị quà, không ghi gì. */
    async preview(args = {}) {
        return redeemSvc.preview(this, args);
    }

    /** Thực hiện đổi quà: trừ điểm + tạo đơn hàng tổng = 0. */
    async redeem(args = {}) {
        return redeemSvc.redeem(this, args);
    }

    /** Số dư từng loại điểm của khách hàng (cho popup trừ điểm vào đơn). */
    async customer_balances(args = {}) {
        return orderPaymentSvc.customer_balances(this, args);
    }

    /** Các lần trừ điểm 'done' của một đơn hàng (để hiện nút Hoàn). */
    async order_payments(args = {}) {
        return orderPaymentSvc.order_payments(this, args);
    }

    /** Trừ điểm giảm thanh toán đơn: trừ điểm + ghi dòng chi khác (staff adapter). */
    async apply_order_payment(args = {}) {
        return orderPaymentSvc.apply_staff(this, args);
    }

    /** Hoàn một lần trừ điểm vào đơn. */
    async refund_order_payment(args = {}) {
        return orderPaymentSvc.refund_order_payment(this, args);
    }

    async search(domains, opts) {
        if (!this._user_can(auth.ALL_STORER)) {
            const SU = this.db.getModel('wh.storer.user');
            const my = await SU.search([['party', '=', this.user.party_id]]);
            if (Array.isArray(domains)) {
                domains.unshift(['owner', 'IN', my.map(s => s.storer)]);
            }
        }
        return this._search(domains, opts, {});
    }
}

module.exports = LoyaltyRedemption;
