const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const mctx = require('../lib/member_context');

/**
 * bt.member — Facade hồ sơ + ngữ cảnh thành viên cho App Member (ADR-0001).
 * KHÔNG chứa nghiệp vụ tài chính/giá; chỉ orchestration + shaping. Mọi dữ liệu scope theo
 * customer_id phân giải từ bt_member_account của user đăng nhập (isolation — client không gửi customer).
 * Backed trên bt_member_account để có này.db; thao tác qua lib/member_context.
 */
class BtMember extends Model {
    constructor(db) {
        super('bt_member_account', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
        }, db);
    }

    // FACADE — KHÔNG sở hữu DDL bảng bt_member_account (bt.member.account là chủ schema).
    // Model này chỉ khai mỗi `id` để có this.db; nếu chạy sync() thật, nó sẽ DROP mọi cột
    // thật của bảng (user_id/customer_id/...). Vô hiệu hoá mọi thao tác schema.
    async _drop() {}
    async _create_table() {}
    async sync() {}
    async init() {}

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
            // App Member
            profile: auth.MEMBER.id,
            regions: auth.MEMBER.id,
            set_region: auth.MEMBER.id,
            credit_summary: auth.MEMBER.id,
            change_password: auth.MEMBER.id,
            update_profile: auth.MEMBER.id,
        };
    }

    /** ACC-03 — Đổi mật khẩu: xác thực MK cũ, đặt MK mới, gỡ cờ buộc đổi. body [{old_password, new_password}]. */
    async change_password(arg) {
        arg = arg || {};
        const oldPass = arg.old_password || '';
        const newPass = arg.new_password || '';
        if (!newPass || newPass.length < 10) throw new Error('Mật khẩu mới phải từ 10 ký tự'); // khớp policy mặc định (Account.write)
        const acc = await mctx.loadAccount(this.db, this.user.id, this.context);
        const Account = this.db.getModel('user', this.context);
        // user.findById/read STRIP cột password (bảo mật) → phải đọc kèm hash qua findForAuth để verify.
        const authUser = await Account.findForAuth(this.user.username);
        if (!authUser) throw new Error('Không tìm thấy tài khoản');
        const ok = await this.db.app.auth.verify(authUser.password, oldPass);
        if (!ok) throw new Error('Mật khẩu hiện tại không đúng');
        // Account.write tự hash + check policy. Gỡ cờ buộc đổi MK tại NGUỒN (account) trong
        // cùng lệnh ghi → không có cửa sổ "đã đổi MK nhưng cờ còn bật".
        await Account.write({ id: this.user.id, password: newPass, force_change_password: false });
        const MA = this.db.getModel('bt.member.account', this.context);
        // DEPRECATED (contract sau ≥2 sprint): ghi kèm để bản build cũ không bắt đổi MK lại.
        await MA.write({ id: acc.id, must_change_password: false });
        return { ok: true };
    }

    /** ACC-07 — Cập nhật hồ sơ giao hàng: địa chỉ + người liên hệ. body [{address_raw, contact_number, billing_name}]. */
    async update_profile(arg) {
        arg = arg || {};
        const acc = await mctx.loadAccount(this.db, this.user.id, this.context);
        const Customer = this.db.getModel('wh.customer', this.context);
        const patch = { id: acc.customer_id };
        if (arg.address_raw != null) patch.address_raw = String(arg.address_raw);
        if (arg.contact_number != null) patch.contact_number = String(arg.contact_number);
        if (arg.billing_name != null) patch.billing_name = String(arg.billing_name);
        await Customer.write(patch);
        return { ok: true };
    }

    /** Nhãn nhóm thành viên từ config bt.member.groups (N1–N4 → sale.customer.group). */
    async _group_label(groupId) {
        if (!groupId) return null;
        const Setting = this.db.getModel('res.setting', this.context);
        const raw = await Setting.readStr('bt.member.groups', '[]');
        let cfg = [];
        try { cfg = JSON.parse(raw); } catch (e) { cfg = []; }
        const hit = Array.isArray(cfg) ? cfg.find((g) => Number(g.group_id) === Number(groupId)) : null;
        return hit ? { code: hit.code, label: hit.label } : null;
    }

    /**
     * ACC-06 — Hồ sơ + ngữ cảnh: đơn vị, mã KH, địa chỉ, nhóm, (các) khu vực + khu vực đang chọn,
     * cờ buộc đổi mật khẩu. Công nợ/hạn mức tổng quan lấy qua credit_summary (không nhúng ở đây để
     * profile luôn nhẹ). body {} → {...}
     */
    async profile() {
        const acc = await mctx.loadAccount(this.db, this.user.id, this.context);
        const { region, regions } = await mctx.resolveActiveRegion(this.db, acc, this.context);
        const Customer = this.db.getModel('wh.customer', this.context);
        const customer = await Customer.findById(acc.customer_id);
        const group = await this._group_label(acc.group_id);
        return {
            user_id: this.user.id,
            name: this.user.name,
            mobile: this.user.username, // đăng nhập bằng SĐT (username = phone)
            customer: {
                id: customer.id,
                code: customer.code,
                name: customer.name,
                billing_name: customer.billing_name,
                address_raw: customer.address_raw,
                contact_number: customer.contact_number,
            },
            group: group ? { id: acc.group_id, ...group } : null,
            regions,
            current_region: region,
            // NGUỒN: account.force_change_password (this.user nạp mới mỗi request từ JWT).
            // Fallback bt_member_account.must_change_password cho member cũ chưa chạy
            // classify-member-accounts — bỏ fallback khi contract cột deprecated.
            must_change_password: this.user.force_change_password === true || acc.must_change_password === true,
        };
    }

    /** ACC-09 — Danh sách khu vực member được phép + khu vực đang chọn. body {} → {regions, current}. */
    async regions() {
        const acc = await mctx.loadAccount(this.db, this.user.id, this.context);
        const { region, regions } = await mctx.resolveActiveRegion(this.db, acc, this.context);
        return { regions, current: region };
    }

    /**
     * ACC-09 — Đổi khu vực đang xem. body { region_id }. Chỉ cho chọn khu vực member được gán
     * (chống chọn khu vực ngoài phạm vi). → { current }
     */
    async set_region(arg) {
        arg = arg || {};
        const region_id = Number(arg.region_id);
        if (!region_id) throw new Error('Thiếu region_id');
        const acc = await mctx.loadAccount(this.db, this.user.id, this.context);
        const regions = await mctx.memberRegions(this.db, acc.customer_id, this.context);
        const target = regions.find((r) => r.id === region_id);
        if (!target) throw new Error('Khu vực không hợp lệ hoặc bạn không được phép truy cập');
        const Account = this.db.getModel('bt.member.account', this.context);
        await Account.write({ id: acc.id, current_region_id: region_id });
        return { current: target };
    }

    /** ACC-06 — Công nợ & hạn mức tổng quan (facade → accounting/liabilities). body {} → {...}. */
    async credit_summary() {
        const acc = await mctx.loadAccount(this.db, this.user.id, this.context);
        const { region } = await mctx.resolveActiveRegion(this.db, acc, this.context);
        const owner = region ? (await this.db.getModel('bt.region', this.context).findById(region.id)).storer_id : null;
        const Lia = this.db.getModel('lia.customer', this.context);
        const liabilities = await Lia.liabilities(acc.customer_id, owner);
        return { customer_id: acc.customer_id, owner, region, liabilities };
    }
}

module.exports = BtMember;
