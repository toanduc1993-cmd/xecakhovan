/* global AbortSignal */
const {BaseProvider} = require('template-core/services/providers');

/**
 * xeca-zalo-bot — gửi thông báo vận hành XECA Kho vận vào MỘT nhóm Zalo qua Zalo Bot Platform (SPEC-zalo-bot-nhom).
 * Cấu hình ở System → Settings → Service Providers (provider_class = 'xeca-zalo-bot'), lưu MÃ HOÁ trong
 * sys_service_provider — KHÔNG đặt mã bot trong config/, không ghi ra log.
 *
 * config:
 *   mode            : 'log' — chỉ ghi log (mặc định, khi chưa có mã bot) | 'bot' — gửi thật
 *   token           : mã bot Zalo (Zalo Bot Creator gửi qua tin nhắn Zalo khi tạo bot)
 *   baseURL         : https://bot-api.zaloplatforms.com
 *   timeout_ms      : chờ tối đa mỗi lần gọi (mặc định 20000)
 *   min_interval_ms : khoảng cách tối thiểu giữa hai tin trong một tiến trình (mặc định 1000) — tài liệu Zalo không nêu giới hạn tốc độ
 *   retries         : số lần gửi lại lỗi tạm thời ngay trong lần gửi (mặc định 2), giãn cách retry_delay_ms × 2^lần (mặc định 2000)
 *
 * Mã lỗi (tài liệu https://bot.zaloplatforms.com/docs/error-code/, quyết định 22/12/2026):
 *   403 (Zalo ghi "lỗi hệ thống"), 408, 503, lỗi mạng / quá thời gian → gửi lại, giãn cách tăng dần;
 *   429 = hết hạn mức tin trong tháng của bot → KHÔNG gửi lại (err.quota), nơi gọi cảnh báo Quản trị;
 *   401 = mã bot sai / đã đặt lại → không gửi lại (err.unauthorized); 400, 404, 410, 422, 423, mã khác → không gửi lại.
 */
const API = 'https://bot-api.zaloplatforms.com';
const MAX_TEXT = 2000; // sendMessage: text 1–2000 ký tự
const RETRY_CODES = [403, 408, 503];
const DEFAULT_TIMEOUT_MS = 20000;

const ERROR_TEXT = {
    400: 'yêu cầu sai (thiếu / sai tham số)', 401: 'mã bot Zalo sai hoặc đã đặt lại', 403: 'lỗi hệ thống Zalo',
    404: 'sai tên hàm', 408: 'Zalo quá thời gian chờ', 410: 'chat_id không hợp lệ', 422: 'bot không được gửi vào cuộc trò chuyện này',
    423: 'nội dung có từ nhạy cảm / bị cấm', 429: 'hết hạn mức tin trong tháng của bot', 503: 'Zalo đang bảo trì',
};

/** Lỗi gọi Zalo: code = error_code của Zalo (0 = lỗi mạng / quá thời gian), retryable / quota / unauthorized. */
class ZaloError extends Error {
    constructor(code, description){
        const what = ERROR_TEXT[code] || (code ? `mã lỗi ${code}` : 'không gọi được máy chủ Zalo');
        super(`Zalo${code ? ' ' + code : ''}: ${what}${description ? ` — ${description}` : ''}`);
        this.code = code;
        this.quota = code === 429;
        this.unauthorized = code === 401;
        this.retryable = !code || RETRY_CODES.includes(code) || (code >= 500 && code < 600);
    }
}

/**
 * Tách nội dung thành các tin ≤ max ký tự (đếm theo String.length — không vượt giới hạn dù Zalo đếm theo đơn vị nào).
 * Tin dài: mỗi đoạn có tiền tố "(i/n) "; cắt ở xuống dòng, không được thì khoảng trắng, cuối cùng cắt cứng
 * (không cắt đôi cặp ký tự đại diện).
 */
function splitText(text, max = MAX_TEXT){
    const s = String(text == null ? '' : text).trim();
    if (!s) return [];
    if (s.length <= max) return [s];
    const budget = max - 12; // chừa chỗ cho "(nn/nn) "
    const out = [];
    let rest = s;
    while (rest.length > budget){
        let cut = rest.lastIndexOf('\n', budget);
        if (cut < budget / 2) cut = rest.lastIndexOf(' ', budget);
        if (cut < budget / 2){
            cut = budget;
            const c = rest.charCodeAt(cut - 1);
            if (c >= 0xD800 && c <= 0xDBFF) cut -= 1;
        }
        out.push(rest.slice(0, cut).trimEnd());
        rest = rest.slice(cut).trimStart();
    }
    if (rest) out.push(rest);
    return out.map((p, i) => `(${i + 1}/${out.length}) ${p}`);
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

// Giới hạn tốc độ trong tiến trình: các bản provider (getProvider tạo mới mỗi lần) dùng chung một mốc.
let nextSlot = 0;
async function throttle(ms, now = Date.now()){
    const at = Math.max(now, nextSlot);
    nextSlot = at + ms;
    if (at > now) await sleep(at - now);
}

class XecaZaloBotProvider extends BaseProvider {
    constructor(opts = {}){
        super(opts);
        this.opts = Object.assign({mode: 'log', token: '', baseURL: API, timeout_ms: DEFAULT_TIMEOUT_MS, min_interval_ms: 1000,
            retries: 2, retry_delay_ms: 2000}, opts);
        this._fetch = opts._fetch || ((...a) => fetch(...a)); // tiêm cho test
        this._sleep = opts._sleep || sleep;
    }

    static get_config(){
        return {
            id: 'xeca-zalo-bot',
            name: 'XECA Kho vận → Zalo Bot (nhóm Zalo vận hành)',
            config_template: {mode: 'log', token: '', baseURL: API, timeout_ms: DEFAULT_TIMEOUT_MS, min_interval_ms: 1000},
        };
    }

    _log(level, obj, msg){
        const lg = this._logger || (this.opts.db && this.opts.db.app && this.opts.db.app.logger);
        if (lg && typeof lg[level] === 'function') lg[level](obj, msg);
    }

    isConfigured(){
        if (this.opts.mode === 'log') return true;
        return this.opts.mode === 'bot' && Boolean(String(this.opts.token || '').trim());
    }

    /** Che mã bot trong chuỗi (thư viện mạng có thể chèn địa chỉ gọi vào lỗi). */
    _mask(s){
        const t = String(this.opts.token || '').trim();
        return t ? String(s).split(t).join('***') : String(s);
    }

    /** Gọi một hàm Bot API (POST JSON) — trả result, lỗi ném ZaloError. Không gửi lại ở đây. */
    async _call(method, params = {}){
        const token = String(this.opts.token || '').trim();
        const base = String(this.opts.baseURL || API).replace(/\/+$/, '');
        let res;
        try {
            res = await this._fetch(`${base}/bot${token}/${method}`, {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify(params),
                signal: AbortSignal.timeout(Number(this.opts.timeout_ms) || DEFAULT_TIMEOUT_MS),
            });
        } catch (e){
            const cause = e && e.cause ? ` (${e.cause.code || e.cause.message || e.cause})` : '';
            throw new ZaloError(0, this._mask(`${e.name === 'TimeoutError' ? 'quá thời gian chờ' : e.message}${cause}`));
        }
        let body = null;
        try { body = await res.json(); } catch { body = null; }
        if (!body || body.ok !== true){
            const code = Number((body && body.error_code) || res.status) || 0;
            throw new ZaloError(code, this._mask((body && body.description) || (body ? '' : `HTTP ${res.status}, không phải JSON`)));
        }
        return body.result;
    }

    /** Gọi kèm gửi lại lỗi tạm thời, giãn cách tăng dần. */
    async _callRetry(method, params){
        const retries = Math.max(0, Number(this.opts.retries) || 0);
        for (let i = 0; ; i++){
            try {
                return await this._call(method, params);
            } catch (e){
                if (!(e instanceof ZaloError) || !e.retryable || i >= retries) throw e;
                const wait = (Number(this.opts.retry_delay_ms) || 0) * 2 ** i;
                this._log('warn', {method, code: e.code, attempt: i + 1, wait}, 'xeca-zalo-bot: lỗi tạm thời, gửi lại');
                await this._sleep(wait);
            }
        }
    }

    async getMe(){
        if (this.opts.mode !== 'bot') throw new Error('Provider xeca-zalo-bot đang ở mode=log — đặt mode "bot" và mã bot để kiểm tra');
        if (!this.isConfigured()) throw new Error('Provider xeca-zalo-bot chưa có mã bot (token)');
        return this._call('getMe');
    }

    /**
     * Gửi một tin (cùng dạng tham số với provider telegram: {channel_id, message}); tin > 2000 ký tự tách nhiều tin.
     * Nội dung là chữ thường — không gửi parse_mode (định dạng Markdown của Telegram không dùng ở đây).
     * @returns {{sent: number, parts: number, message_ids: string[], mode: string}}
     * @throws ZaloError — kèm err.sent = số đoạn đã gửi được trước đoạn lỗi
     */
    async send({channel_id: chatId, message} = {}){
        const parts = splitText(message);
        if (!chatId || !parts.length) throw new ZaloError(400, 'thiếu chat_id hoặc nội dung');
        if (this.opts.mode === 'log'){
            this._log('info', {chat_id: chatId, parts: parts.length, chars: String(message).length}, 'xeca-zalo-bot (mode=log) — không gửi đi');
            return {sent: 0, parts: parts.length, message_ids: [], mode: 'log'};
        }
        if (!this.isConfigured()) throw new Error('Provider xeca-zalo-bot chưa có mã bot (mode=bot)');
        const ids = [];
        for (const text of parts){
            await throttle(Math.max(0, Number(this.opts.min_interval_ms) || 0));
            try {
                const r = await this._callRetry('sendMessage', {chat_id: String(chatId), text});
                ids.push(r && r.message_id);
            } catch (e){
                e.sent = ids.length;
                throw e;
            }
        }
        return {sent: ids.length, parts: parts.length, message_ids: ids, mode: 'bot'};
    }

    async test(){
        if (this.opts.mode === 'log') return {message: 'Ok (mode=log — KHÔNG gửi Zalo)', mode: 'log'};
        const me = await this.getMe();
        return {message: `Ok — bot ${me.display_name || me.account_name || me.id} (${me.account_type || '?'})`, mode: 'bot', bot: me};
    }
}

XecaZaloBotProvider.ZaloError = ZaloError;
XecaZaloBotProvider.splitText = splitText;
XecaZaloBotProvider.MAX_TEXT = MAX_TEXT;
XecaZaloBotProvider._resetThrottle = () => { nextSlot = 0; };
module.exports = XecaZaloBotProvider;
