const core = require('template-core');
const { Model } = core.models;
const auth = require('../auth');
const mctx = require('../lib/member_context');

/**
 * bt.member.support — Facade hỗ trợ/liên hệ cho App Member (BRD §4.12).
 * FAQ + hotline + sales phụ trách. Nội dung quản trị tập trung (setting/CMS). No own table.
 */
class BtMemberSupport extends Model {
    constructor(db) { super('res_setting', {}, db); }
    async init() {}
    async sync() {}

    permissions() {
        return {
            faq: auth.MEMBER.id,
            contacts: auth.MEMBER.id,
        };
    }

    /** §4.12 — FAQ theo chủ đề (nội dung đã xuất bản). body {} → [faq...]. */
    async faq() {
        const Setting = this.db.getModel('res.setting', this.context);
        const raw = await Setting.readStr('bt.member.faq', '[]');
        try { return JSON.parse(raw); } catch (e) { return []; }
    }

    /**
     * §4.12 — Hotline + Zalo OA + sales phụ trách (theo khu vực/nhóm). body {} → {...}.
     * Sales phụ trách theo khu vực: mở rộng khi chốt nguồn; MVP trả hotline/Zalo từ setting.
     */
    async contacts() {
        await mctx.loadAccount(this.db, this.user.id, this.context); // chỉ member mới xem
        const Setting = this.db.getModel('res.setting', this.context);
        return {
            hotline: await Setting.readStr('bt.member.hotline', ''),
            zalo_oa: await Setting.readStr('bt.member.zalo_oa', ''),
            sales: null, // TODO(GĐ sau): sales phụ trách theo khu vực/nhóm
        };
    }
}

module.exports = BtMemberSupport;
