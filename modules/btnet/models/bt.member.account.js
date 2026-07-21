const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const required = true;

/**
 * bt.member.account — Ánh xạ account(user) ↔ wh.customer cho App Member (ADR-0001).
 * Là NGUỒN duy nhất phân giải customer_id/nhóm/khu vực-đang-chọn của user đăng nhập
 * (dùng bởi lib/member_context). Provisioning (gán SĐT/MK/nhóm/khu vực) làm ở web admin/ETL.
 */
class BtMemberAccount extends Model {
    constructor(db) {
        super('bt_member_account', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            user_id: { datatype: DATATYPES.INTEGER, required, label: 'Tài khoản', relationship: { model: 'user' } },
            customer_id: { datatype: DATATYPES.INTEGER, required, label: 'Thành viên', relationship: { model: 'wh.customer' } },
            group_id: { datatype: DATATYPES.INTEGER, label: 'Nhóm thành viên', relationship: { model: 'sale.customer.group' } },
            current_region_id: { datatype: DATATYPES.INTEGER, label: 'Khu vực đang chọn', relationship: { model: 'bt.region' } },
            must_change_password: { datatype: DATATYPES.BOOLEAN, label: 'Buộc đổi mật khẩu' },
        }, db);
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
        };
    }
}

module.exports = BtMemberAccount;
