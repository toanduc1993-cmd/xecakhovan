const core = require('template-core');
const { Model } = core.models;

/**
 * bt.member.app — Kiểm soát phiên bản App Member (chặn bản pilot cũ khi đã có bản mới).
 *
 * Cấu hình ở res.setting (đổi được KHÔNG cần deploy):
 *   bt.member.app.min_build      — build tối thiểu còn được dùng. App có build < giá trị này bị CHẶN.
 *   bt.member.app.latest_version — nhãn phiên bản mới nhất để hiển thị (vd "1.2.0").
 *   bt.member.app.update_url     — link tải bản mới (store hoặc file APK).
 *   bt.member.app.update_message — thông điệp hiển thị trên màn chặn.
 *
 * Quy ước: so theo BUILD NUMBER (phần `+N` của pubspec version) — số nguyên tăng dần, so sánh
 * không mơ hồ như semver. Đặt min_build = 0 (mặc định) ⇒ KHÔNG chặn ai.
 *
 * No own table (chỉ đọc setting).
 */
class BtMemberApp extends Model {
    constructor(db) { super('res_setting', {}, db); }
    async init() {}
    async sync() {}

    permissions() {
        // true = không đòi quyền riêng (mọi tài khoản đã đăng nhập đều gọi được).
        // Cần vậy để app đang bị chặn vẫn hỏi được thông tin cập nhật.
        return { version: true };
    }

    /**
     * body { platform?, build? } → { min_build, latest_version, update_url, message, force }
     * `force` = true khi client gửi kèm `build` và build đó < min_build (server tự kết luận,
     * client không phải tự so sánh; vẫn trả min_build để client so lại nếu muốn).
     */
    async version(arg) {
        arg = arg || {};
        const Setting = this.db.getModel('res.setting', this.context);
        // readStr trả null khi setting chưa tạo → ép '' để client không phải xử lý null.
        const min_build = (await Setting.readInt('bt.member.app.min_build', 0)) || 0;
        const latest_version = (await Setting.readStr('bt.member.app.latest_version')) || '';
        const update_url = (await Setting.readStr('bt.member.app.update_url')) || '';
        const message = (await Setting.readStr('bt.member.app.update_message')) || '';
        const build = Number(arg.build);
        const force = Number.isFinite(build) && build > 0 ? build < min_build : false;
        return { min_build, latest_version, update_url, message, force };
    }
}

module.exports = BtMemberApp;
