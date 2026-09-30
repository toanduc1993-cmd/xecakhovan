const {BaseProvider} = require('template-core/services/providers');
const axios = require('axios');

/**
 * xeca-lilog-btcom — gửi sự kiện trạng thái từ XECA Kho vận về Lilog BTCOM (ADR XK-0003).
 * Cấu hình ở System → Settings → Service Providers (provider_class = 'xeca-lilog-btcom'), lưu MÃ HOÁ
 * trong sys_service_provider — KHÔNG đặt trong config/, không hardcode URL/token.
 *
 * config:
 *   mode      : 'log'  — chỉ ghi log, coi như đã gửi (khi phía Lilog chưa có endpoint)
 *               'http' — POST envelope tới url
 *   url       : endpoint nhận sự kiện của Lilog BTCOM (SPEC-lilog-btcom-tich-hop §4)
 *   token     : Bearer token do Lilog cấp
 *   timeoutMs : timeout mỗi lần gửi
 * Retry/DLQ do queue kv-outbox đảm nhiệm — provider chỉ gửi 1 lần và ném lỗi khi thất bại.
 */
class XecaLilogBtcomProvider extends BaseProvider {
    constructor(opts = {}){
        super(opts);
        this.opts = Object.assign({mode: 'log', url: '', token: '', timeoutMs: 10000}, opts);
        this._http = opts._http || axios; // tiêm cho test
    }

    static get_config(){
        return {
            id: 'xeca-lilog-btcom',
            name: 'XECA Kho vận → Lilog BTCOM (sự kiện trạng thái)',
            config_template: {mode: 'log', url: '', token: '', timeoutMs: 10000},
        };
    }

    _log(level, obj, msg){
        const lg = this._logger || (this.opts.db && this.opts.db.app && this.opts.db.app.logger);
        if (lg && typeof lg[level] === 'function') lg[level](obj, msg);
    }

    isConfigured(){
        if (this.opts.mode === 'log') return true;
        return this.opts.mode === 'http' && Boolean(this.opts.url && this.opts.token);
    }

    /**
     * Gửi một envelope. Idempotency-Key = event_id để phía Lilog bỏ qua bản trùng.
     * @returns {{sent: true, mode: string, status?: number}}
     */
    async send_event(envelope){
        if (this.opts.mode === 'log'){
            this._log('info', {event_id: envelope.event_id, event_type: envelope.event_type},
                'xeca-lilog-btcom (mode=log) — không gửi đi');
            return {sent: true, mode: 'log'};
        }
        if (!this.isConfigured()){
            throw new Error('Provider xeca-lilog-btcom chưa cấu hình url/token');
        }
        const res = await this._http.post(this.opts.url, envelope, {
            timeout: this.opts.timeoutMs,
            headers: {
                'Authorization': `Bearer ${this.opts.token}`,
                'Idempotency-Key': envelope.event_id,
                'Content-Type': 'application/json',
            },
            validateStatus: () => true,
        });
        if (res.status < 200 || res.status >= 300){
            throw new Error(`Lilog BTCOM trả HTTP ${res.status}`);
        }
        return {sent: true, mode: 'http', status: res.status};
    }

    async test(){
        if (!this.isConfigured()) throw new Error('Chưa cấu hình url/token (mode=http)');
        return {message: 'Ok', mode: this.opts.mode, url: this.opts.mode === 'http' ? this.opts.url : undefined};
    }
}

module.exports = XecaLilogBtcomProvider;
