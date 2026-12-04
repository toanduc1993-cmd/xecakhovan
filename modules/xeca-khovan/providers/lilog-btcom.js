const {BaseProvider} = require('template-core/services/providers');
const axios = require('axios');

/**
 * Mã HTTP Lilog trả mà gửi lại cũng không khác (YCBS-03 Gói H): 400 sự kiện sai dạng / loại lạ, 404 không có vận đơn, 410.
 * Các mã khác (409 chờ bước trước, 422 lỗi nghiệp vụ người dùng sửa được, 401, 429, 5xx) vẫn gửi lại tối đa 24 giờ như trước.
 */
const PERMANENT_HTTP = [400, 404, 410];

/** Lỗi gửi sự kiện: kèm mã HTTP, mã lỗi và lời nhắn Lilog trả ({ok: false, error: {code, message, details}}). */
function httpError(res){
    const err = res.data && typeof res.data === 'object' && res.data.error ? res.data.error : {};
    const details = Array.isArray(err.details) && err.details.length ? err.details.join('; ') : (err.message || '');
    const what = [err.code, details && details !== err.code ? details : ''].filter(Boolean).join(': ');
    const e = new Error(`Lilog BTCOM trả HTTP ${res.status}${what ? ` — ${what}` : ''}`);
    e.httpStatus = res.status;
    e.remoteCode = err.code || undefined;
    e.permanent = PERMANENT_HTTP.includes(res.status);
    return e;
}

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
        if (res.status < 200 || res.status >= 300) throw httpError(res);
        return {sent: true, mode: 'http', status: res.status};
    }

    /**
     * Tra tồn kho kho trung chuyển trên Lilog (YCBS-01 §11.3): GET <url gốc>/stock?warehouse=<mã kho>.
     * url của provider là endpoint nhận sự kiện (…/integ/xeca/<id>/events) — đổi đuôi /events thành /stock.
     * @returns {Promise<Array<{product_code, product_name, lot, expired_date, receive_date, available, unit}>>}
     */
    async stock(warehouseCode){
        if (this.opts.mode !== 'http' || !this.isConfigured()) throw new Error('Provider xeca-lilog-btcom chưa ở mode http — không tra tồn được');
        const url = String(this.opts.url).replace(/\/events\/?$/, '') + '/stock';
        const res = await this._http.get(url, {
            timeout: Math.min(this.opts.timeoutMs || 5000, 5000), // YCBS-01 §11.3: Lilog trả trong 5 giây
            params: {warehouse: warehouseCode},
            headers: {Authorization: `Bearer ${this.opts.token}`},
            validateStatus: () => true,
        });
        if (res.status < 200 || res.status >= 300) throw new Error(`Lilog BTCOM trả HTTP ${res.status} khi tra tồn`);
        return (res.data && res.data.lines) || [];
    }

    /**
     * YCBS-03 đợt 3, Gói F (mục 10.2.2): nhật ký nhập xuất kho trung chuyển trên Lilog — GET <url gốc>/journal?warehouse=&from=&to=
     * (gói integ-XECA 2.2.0 trở lên, tối đa 31 ngày một lần gọi).
     * @returns {Promise<Array<{at, kind, inventory_code, order_code, xeca_code, product_code, product_name, lot, expired_date, qty, unit}>>}
     */
    async journal(warehouseCode, from, to){
        if (this.opts.mode !== 'http' || !this.isConfigured()) throw new Error('Provider xeca-lilog-btcom chưa ở mode http — không tra nhật ký được');
        const url = String(this.opts.url).replace(/\/events\/?$/, '') + '/journal';
        const res = await this._http.get(url, {
            timeout: Math.min(this.opts.timeoutMs || 10000, 10000),
            params: {warehouse: warehouseCode, from, to},
            headers: {Authorization: `Bearer ${this.opts.token}`},
            validateStatus: () => true,
        });
        if (res.status === 404 && !(res.data && res.data.error)) throw new Error('Lilog chưa có cổng nhật ký (gói integ-XECA 2.2.0 trở lên)');
        if (res.status < 200 || res.status >= 300){
            throw new Error(`Lilog BTCOM trả HTTP ${res.status} khi tra nhật ký${res.data && res.data.error ? ': ' + res.data.error.message : ''}`);
        }
        return (res.data && res.data.lines) || [];
    }

    /**
     * Nút Test (SPEC-ycbs01 §13): mode http gọi thật tới Lilog để kiểm url + token — GET …/stock không tham số
     * cần cùng token với webhook sự kiện: 401 = token sai; 400 (thiếu warehouse) / 200 = kết nối và token đúng.
     * mode log nói rõ là KHÔNG gửi gì.
     */
    async test(){
        if (this.opts.mode === 'log') return {message: 'Mode log — chỉ ghi log, KHÔNG gửi sự kiện sang Lilog', mode: 'log'};
        if (!this.isConfigured()) throw new Error('Chưa cấu hình url/token (mode=http)');
        const url = String(this.opts.url).replace(/\/events\/?$/, '') + '/stock';
        let res;
        try {
            res = await this._http.get(url, {timeout: Math.min(this.opts.timeoutMs || 5000, 5000),
                headers: {Authorization: `Bearer ${this.opts.token}`}, validateStatus: () => true});
        } catch (e){
            throw new Error(`Không kết nối được Lilog BTCOM (${url}): ${e.message}`);
        }
        if (res.status === 401 || res.status === 403) throw new Error(`Lilog từ chối token (HTTP ${res.status}) — kiểm token = webhookToken của provider bên Lilog`);
        if (res.status === 404) throw new Error(`Không thấy endpoint (HTTP 404) — kiểm url, dạng …/integ/xeca/<id provider>/events`);
        if (res.status >= 500) throw new Error(`Lilog BTCOM lỗi HTTP ${res.status}`);
        return {message: 'Ok — kết nối và token đúng', mode: 'http', url: this.opts.url};
    }
}

module.exports = XecaLilogBtcomProvider;
module.exports.PERMANENT_HTTP = PERMANENT_HTTP;
module.exports.httpError = httpError;
