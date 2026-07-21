const core = require('template-core');
const { Model } = core.models;
const auth = require('../auth');
const mctx = require('../lib/member_context');

/**
 * bt.member.notification — Facade thông báo cho App Member (BRD §4.8).
 * Hộp thư in-app: forward sys.notification. Đăng ký FCM device token: ghi bt_member_device.
 * Gửi push (FCM qua firebase-admin, SAU commit qua BullMQ) triển khai ở lớp worker — không ở đây.
 * No own table (thao tác trên bt_member_device / sys_notification).
 */
class BtMemberNotification extends Model {
    constructor(db) { super('bt_member_device', {}, db); }
    async init() {}
    async sync() {}

    permissions() {
        return {
            inbox: auth.MEMBER.id,
            mark_read: auth.MEMBER.id,
            register_device: auth.MEMBER.id,
        };
    }

    /** §4.8 — Hộp thư trong app (forward sys.notification của user đăng nhập). */
    async inbox() {
        const Noti = this.db.getModel('sys.notification', this.context || { user: this.user });
        return Noti.mine();
    }

    /** §4.8 — Đánh dấu đã đọc. body [notification_id]. */
    async mark_read(id) {
        const Noti = this.db.getModel('sys.notification', this.context || { user: this.user });
        return Noti.mark_read(id);
    }

    /**
     * §4.8 — Đăng ký FCM device token cho member. body { token, platform }.
     * Idempotent theo token (unique). → { ok }.
     */
    async register_device(arg) {
        arg = arg || {};
        const token = String(arg.token || '').trim();
        if (!token) throw new Error('Thiếu token');
        const acc = await mctx.loadAccount(this.db, this.user.id, this.context);
        const Device = this.db.getModel('bt.member.device', this.context);
        const existed = await Device.first([['token', '=', token]]);
        if (existed) {
            await Device.write({ id: existed.id, customer_id: acc.customer_id, platform: arg.platform || existed.platform, enabled: true });
        } else {
            await Device.write({ customer_id: acc.customer_id, token, platform: arg.platform || null, enabled: true });
        }
        return { ok: true };
    }
}

module.exports = BtMemberNotification;
