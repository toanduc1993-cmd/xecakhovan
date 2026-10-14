const crypto = require('crypto');
const {BaseProvider} = require('template-core/services/providers');

/**
 * xeca-fcm — gửi thông báo đẩy về app tài xế qua Firebase Cloud Messaging (SPEC §6.1, ADR XK-0005).
 * Cấu hình ở System → Settings → Service Providers (provider_class = 'xeca-fcm'), lưu MÃ HOÁ trong
 * sys_service_provider — KHÔNG đặt service account trong config/.
 *
 * config:
 *   mode            : 'log' — chỉ ghi log (mặc định, khi chưa có Firebase project) | 'fcm' — gửi thật
 *   service_account : JSON service account của Firebase project (chuỗi JSON hoặc object)
 *   timeout_ms      : chờ tối đa mỗi lần gọi FCM (mặc định 20000)
 */
const MAX_TOKENS = 500; // giới hạn sendEachForMulticast
// Tường lửa bỏ gói (DROP) tới googleapis.com làm firebase-admin chờ mãi -> job kv-notify treo không báo lỗi (sự cố lab 06/10/2026).
const DEFAULT_TIMEOUT_MS = 20000;

/** Chặn chờ vô hạn: quá ms thì ném lỗi (lời gọi gốc vẫn chạy nền, kết quả bị bỏ). */
function withTimeout(promise, ms, what){
    let timer;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${what}: quá ${ms / 1000}s không phản hồi — kiểm tra kết nối ra oauth2.googleapis.com, fcm.googleapis.com`)), ms);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
// Chỉ các mã chắc chắn do token (invalid-argument có thể do nội dung tin — không xoá token vì nó).
const INVALID_TOKEN = ['messaging/registration-token-not-registered', 'messaging/invalid-registration-token'];

class XecaFcmProvider extends BaseProvider {
    constructor(opts = {}){
        super(opts);
        this.opts = Object.assign({mode: 'log', service_account: null}, opts);
        this._messaging = opts._messaging || null; // tiêm cho test
    }

    static get_config(){
        return {
            id: 'xeca-fcm',
            name: 'XECA Kho vận → Firebase Cloud Messaging (thông báo app tài xế)',
            config_template: {mode: 'log', service_account: ''},
        };
    }

    _log(level, obj, msg){
        const lg = this._logger || (this.opts.db && this.opts.db.app && this.opts.db.app.logger);
        if (lg && typeof lg[level] === 'function') lg[level](obj, msg);
    }

    _serviceAccount(){
        const sa = this.opts.service_account;
        if (!sa) return null;
        const obj = typeof sa === 'string' ? JSON.parse(sa) : sa;
        if (!obj.project_id || !obj.client_email || !obj.private_key) throw new Error('service_account thiếu project_id/client_email/private_key');
        return obj;
    }

    isConfigured(){
        if (this.opts.mode === 'log') return true;
        return this.opts.mode === 'fcm' && Boolean(this.opts.service_account);
    }

    /** firebase-admin messaging, 1 app Firebase cho mỗi service account (đổi key trên UI → app mới, không cần redeploy). */
    _getMessaging(){
        if (this._messaging) return this._messaging;
        const sa = this._serviceAccount();
        const {initializeApp, getApps, cert} = require('firebase-admin/app');
        const {getMessaging} = require('firebase-admin/messaging');
        const name = 'xeca-fcm-' + crypto.createHash('sha256').update(sa.client_email + ':' + (sa.private_key_id || '')).digest('hex').slice(0, 16);
        const app = getApps().find(a => a.name === name) || initializeApp({credential: cert(sa), projectId: sa.project_id}, name);
        this._messaging = getMessaging(app);
        return this._messaging;
    }

    /**
     * Gửi 1 thông báo tới nhiều token.
     * @param {string[]} tokens
     * @param {{title: string, body: string, data?: object}} message data: giá trị phải là chuỗi (FCM)
     * @returns {{sent: number, failed: number, invalid: string[], errors: string[], mode: string}} invalid = token cần xoá,
     *   errors = các mã lỗi FCM khác nhau (ghi kv_notice.push_error)
     */
    async send(tokens, message){
        const list = [...new Set((tokens || []).filter(Boolean))];
        if (!list.length) return {sent: 0, failed: 0, invalid: [], errors: [], mode: this.opts.mode};
        if (this.opts.mode === 'log'){
            this._log('info', {tokens: list.length, title: message.title}, 'xeca-fcm (mode=log) — không gửi đi');
            return {sent: 0, failed: 0, invalid: [], errors: [], mode: 'log'};
        }
        if (!this.isConfigured()) throw new Error('Provider xeca-fcm chưa cấu hình service_account (mode=fcm)');
        const data = {};
        for (const [k, v] of Object.entries(message.data || {})) data[k] = v == null ? '' : String(v);
        const out = {sent: 0, failed: 0, invalid: [], errors: [], mode: 'fcm'};
        for (let i = 0; i < list.length; i += MAX_TOKENS){
            const batch = list.slice(i, i + MAX_TOKENS);
            const res = await withTimeout(this._getMessaging().sendEachForMulticast({
                tokens: batch,
                notification: {title: message.title, body: message.body},
                data,
                android: {priority: 'high', notification: {channelId: 'xeca_jobs', sound: 'default'}},
                apns: {payload: {aps: {sound: 'default'}}},
            }), Number(this.opts.timeout_ms) || DEFAULT_TIMEOUT_MS, 'FCM');
            out.sent += res.successCount;
            out.failed += res.failureCount;
            res.responses.forEach((r, j) => {
                if (r.success || !r.error) return;
                if (INVALID_TOKEN.includes(r.error.code)) out.invalid.push(batch[j]);
                if (!out.errors.includes(r.error.code)) out.errors.push(r.error.code);
            });
        }
        return out;
    }

    async test(){
        if (!this.isConfigured()) throw new Error('Chưa cấu hình service_account (mode=fcm)');
        if (this.opts.mode === 'fcm') this._getMessaging();
        return {message: 'Ok', mode: this.opts.mode};
    }
}

XecaFcmProvider.withTimeout = withTimeout;
module.exports = XecaFcmProvider;
