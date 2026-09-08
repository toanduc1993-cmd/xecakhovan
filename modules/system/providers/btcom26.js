const { BaseProvider } = require('template-core/services/providers');
const axios = require('axios');

/**
 * btcom26 — API tồn kho điểm bán VNPOST (docs/dms-plan/btcom26/HUONG-DAN-TICH-HOP-DMS.md v1.0).
 * Thiết kế C3 (2026-09-07): BE là PROXY KHÔNG TRẠNG THÁI — App/web hỏi → gọi btcom26 → trả về, KHÔNG lưu tồn,
 * không job đồng bộ (xem lib/vnpost_stock_live.js, đệm bộ nhớ 5').
 * Cấu hình ở System → Settings → Providers (provider_class = 'btcom26'), lưu MÃ HOÁ trong DB
 * (bám khuôn MinIO/ADR-0003). KHÔNG hardcode URL/key.
 * config: { baseUrl, apiKey, timeoutMs }.
 *
 * Client chỉ đọc: health(), outletsStock(params). Tuân thủ hạn mức 60 req/phút (token bucket
 * theo cửa sổ trượt) + đọc RateLimit-Remaining/Reset; 429 → chờ tới Reset rồi gọi lại (≤3 lần);
 * 5xx → thử lại 3 lần (mặc định sau 60s theo hướng dẫn, test tiêm _retryDelayMs); 401/403 → dừng,
 * báo lỗi cấu hình; log request_id khi lỗi. Dấu '+' trong updated_since do URLSearchParams tự mã hoá %2B.
 */
const MAX_PER_MINUTE = 60;
/* 2 hồ sơ retry:
 *  - 'batch' (mặc định, job nền): 5xx/mạng chờ 60s × 3; 429 chờ hết RateLimit-Reset × 3.
 *  - 'interactive' (gọi theo nhu cầu trong request HTTP — App/web): timeout mỗi lần ≤ 8s, 5xx/mạng thử lại
 *    1 lần sau 2s, 429 chỉ chờ nếu Reset ≤ 5s (1 lần), NGÂN SÁCH TỔNG ≤ 12s → vượt ném code 'timeout'.
 *    Bug 07/09: profile batch trong request → BE ngủ 60s → nginx 504, App không bao giờ thấy lý do thật. */
const PROFILES = {
    batch: { timeoutMs: null, retry5xx: 3, retryDelayMs: null, retry429: 3, max429WaitSec: Infinity, budgetMs: Infinity },
    interactive: { timeoutMs: 8000, retry5xx: 1, retryDelayMs: 2000, retry429: 1, max429WaitSec: 5, budgetMs: 12000 },
};
const ERR_CODES = { 400: 'invalid_param', 401: 'unauthorized', 403: 'forbidden', 404: 'not_found', 429: 'rate_limited', 500: 'internal' };

class Btcom26Provider extends BaseProvider {
    constructor(opts = {}) {
        super(opts);
        this.opts = Object.assign({ baseUrl: '', apiKey: '', timeoutMs: 15000 }, opts);
        // Tiêm cho test: _http(url, {headers, timeout}) → {status, headers, data}; _sleep(ms); _now() → ms.
        this._http = opts._http || null;
        this._sleep = opts._sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
        this._now = opts._now || (() => Date.now());
        this._retryDelayMs = opts._retryDelayMs != null ? opts._retryDelayMs : 60000;
        this._maxPerMinute = opts._maxPerMinute || MAX_PER_MINUTE;
        this._sent = []; // mốc ms các request trong 60s gần nhất (token bucket cửa sổ trượt)
        this.lastRateLimit = null; // { limit, remaining, reset } từ header response gần nhất
    }

    static get_config() {
        return {
            id: 'btcom26',
            name: 'btcom26 — tồn kho VNPOST',
            config_template: { baseUrl: '', apiKey: '', timeoutMs: 15000 },
        };
    }

    isConfigured() {
        return Boolean(this.opts.baseUrl && this.opts.apiKey);
    }

    _log(level, obj, msg) {
        const lg = this._logger || (this.opts.db && this.opts.db.app && this.opts.db.app.logger);
        if (lg && typeof lg[level] === 'function') lg[level](obj, msg);
    }

    _url(path, params) {
        const base = String(this.opts.baseUrl || '').replace(/\/+$/, '');
        const qs = new URLSearchParams();
        for (const [k, v] of Object.entries(params || {})) {
            if (v === undefined || v === null || v === '') continue;
            qs.append(k, String(v));
        }
        const q = qs.toString();
        return `${base}${path}${q ? '?' + q : ''}`;
    }

    /** Chờ cho tới khi còn "vé" trong cửa sổ 60s (≤ 60 request/phút). */
    async _throttle() {
        // Contract cho test: _sleep(ms) phải làm _now() tiến ≥ ms — nếu không, guard vòng lặp bên dưới ném lỗi.
        for (let guard = 0; ; guard += 1) {
            if (guard > 1000) throw new Error('btcom26 throttle: không thể lấy vé sau 1000 vòng chờ (đồng hồ không tiến?)');
            const now = this._now();
            this._sent = this._sent.filter((t) => now - t < 60000);
            if (this._sent.length < this._maxPerMinute) {
                this._sent.push(now);
                return;
            }
            const wait = Math.max(50, 60000 - (now - this._sent[0]));
            await this._sleep(wait);
        }
    }

    async _raw(url, timeoutMs) {
        const cfg = { headers: { 'X-API-Key': this.opts.apiKey, Accept: 'application/json' }, timeout: timeoutMs || Number(this.opts.timeoutMs) || 15000 };
        if (this._http) return this._http(url, cfg);
        return axios.get(url, Object.assign({ validateStatus: () => true }, cfg));
    }

    _readRateLimit(headers) {
        const h = headers || {};
        const get = (k) => h[k] != null ? h[k] : h[k.toLowerCase()];
        const rl = { limit: Number(get('RateLimit-Limit')), remaining: Number(get('RateLimit-Remaining')), reset: Number(get('RateLimit-Reset')) };
        if (!Number.isNaN(rl.limit) || !Number.isNaN(rl.remaining) || !Number.isNaN(rl.reset)) this.lastRateLimit = rl;
        return rl;
    }

    /**
     * GET JSON có throttle + retry theo hồ sơ. opts { profile: 'batch'|'interactive', tag? (để log, vd outlet_codes rút gọn) }.
     * Trả body. Ném Error có .code (mã btcom26 | 'network' | 'timeout') + .status + .request_id (+ .reset_sec khi 429).
     */
    async _get(path, params, opts = {}) {
        if (!this.isConfigured()) throw new Error('btcom26 chưa cấu hình — vào System → Settings → Providers → btcom26 (baseUrl + apiKey)');
        const profileName = opts.profile === 'interactive' ? 'interactive' : 'batch';
        const P = PROFILES[profileName];
        const interactive = profileName === 'interactive';
        const url = this._url(path, params);
        const startedAt = this._now();
        const tag = opts.tag || null;
        const budgetLeft = () => P.budgetMs - (this._now() - startedAt);
        const overBudget = (what) => {
            const err = new Error(`btcom26 quá ngân sách ${Math.round(P.budgetMs / 1000)}s (${what})`);
            Object.assign(err, { code: 'timeout', status: null, request_id: null });
            this._log('warn', { url, path, tag, profile: profileName, elapsed_ms: this._now() - startedAt }, 'btcom26 interactive: quá ngân sách');
            return err;
        };
        // interactive: chờ (retry/429) chỉ khi còn đủ ngân sách cho cả lần gọi kế tiếp.
        const canWait = (ms) => !interactive || budgetLeft() - ms >= 1000;
        let attempt429 = 0;
        let attempt5xx = 0;
        for (;;) {
            if (interactive && budgetLeft() <= 0) throw overBudget('trước khi gọi');
            await this._throttle();
            let res;
            try {
                const perCall = interactive ? Math.min(P.timeoutMs, Math.max(1000, budgetLeft())) : null;
                res = await this._raw(url, perCall);
            } catch (e) {
                // lỗi mạng/timeout → coi như 5xx tạm thời
                attempt5xx += 1;
                this._log('warn', { err: e.message, code: e.code, url, path, tag, profile: profileName, attempt: attempt5xx }, 'btcom26 lỗi mạng/timeout');
                if (attempt5xx > P.retry5xx || !canWait(P.retryDelayMs != null ? P.retryDelayMs : this._retryDelayMs)) {
                    const err = new Error(`btcom26 không phản hồi (${e.message})`);
                    Object.assign(err, { code: interactive ? 'upstream_unavailable' : 'network', status: null, request_id: null, cause: e.code || null });
                    throw err;
                }
                await this._sleep(P.retryDelayMs != null ? P.retryDelayMs : this._retryDelayMs);
                continue;
            }
            const rl = this._readRateLimit(res.headers);
            const status = Number(res.status);
            if (status >= 200 && status < 300) return res.data;
            const body = res.data && res.data.error ? res.data.error : {};
            const code = body.code || ERR_CODES[status] || `http_${status}`;
            const requestId = body.request_id || null;
            if (status === 429) {
                attempt429 += 1;
                const waitSec = Number.isFinite(rl.reset) && rl.reset > 0 ? rl.reset : 60;
                const tooLong = waitSec > P.max429WaitSec || !canWait(waitSec * 1000);
                this._log('warn', { url, path, tag, profile: profileName, reset_sec: waitSec, request_id: requestId, attempt: attempt429 }, 'btcom26 429 rate_limited');
                if (attempt429 > P.retry429 || tooLong) {
                    const err = new Error(`btcom26 vượt hạn mức (429)${tooLong ? ` — thử lại sau ${waitSec}s` : ' sau nhiều lần chờ'}`);
                    Object.assign(err, { code, status, request_id: requestId, reset_sec: waitSec });
                    throw err;
                }
                await this._sleep(waitSec * 1000);
                continue;
            }
            if (status >= 500) {
                attempt5xx += 1;
                this._log(interactive ? 'warn' : 'error', { url, path, tag, profile: profileName, status, code, request_id: requestId, attempt: attempt5xx }, 'btcom26 lỗi máy chủ');
                const delay = P.retryDelayMs != null ? P.retryDelayMs : this._retryDelayMs;
                if (attempt5xx > P.retry5xx || !canWait(delay)) {
                    const err = new Error(`btcom26 lỗi máy chủ (${status}${requestId ? ', request_id=' + requestId : ''})`);
                    Object.assign(err, { code: interactive ? 'upstream_unavailable' : code, status, request_id: requestId });
                    throw err;
                }
                await this._sleep(delay);
                continue;
            }
            const msgs = { 401: 'API key sai/thu hồi/hết hạn — kiểm tra cấu hình Providers → btcom26', 403: 'btcom26 từ chối (IP/quyền) — liên hệ btcom26' };
            const err = new Error(`btcom26 ${status} ${code}: ${msgs[status] || body.message || 'lỗi'}${requestId ? ` (request_id=${requestId})` : ''}`);
            Object.assign(err, { code, status, request_id: requestId, fatal: status === 401 || status === 403 });
            this._log(interactive ? 'warn' : 'error', { url, path, tag, profile: profileName, status, code, request_id: requestId }, 'btcom26 lỗi');
            throw err;
        }
    }

    /** GET /health → { ok, client, server_time, data_as_of, unmapped_sku_count }. opts { profile }. */
    async health(opts = {}) {
        return this._get('/health', null, opts);
    }

    /**
     * GET /outlets/stock. params { outlet_codes (mảng hoặc CSV ≤200), updated_since (ISO +07:00),
     * include_zero, include_locked, page_size (≤200), cursor } → { as_of, outlets[], page }.
     * opts { profile: 'batch'|'interactive' } — gọi trong request HTTP PHẢI dùng 'interactive' (≤12s).
     */
    async outletsStock(params = {}, opts = {}) {
        const p = {};
        if (params.outlet_codes) {
            const codes = Array.isArray(params.outlet_codes) ? params.outlet_codes : String(params.outlet_codes).split(',');
            const clean = codes.map((c) => String(c).trim()).filter(Boolean);
            if (clean.length > 200) throw new Error('outlet_codes tối đa 200 mã mỗi request');
            if (clean.length) p.outlet_codes = clean.join(',');
        }
        if (params.updated_since) p.updated_since = params.updated_since;
        if (params.include_zero != null) p.include_zero = params.include_zero ? 'true' : 'false';
        if (params.include_locked != null) p.include_locked = params.include_locked ? 'true' : 'false';
        p.page_size = Math.min(Math.max(parseInt(params.page_size, 10) || 200, 1), 200);
        if (params.cursor) p.cursor = params.cursor;
        const tag = p.outlet_codes ? { outlet_codes: p.outlet_codes.length > 60 ? p.outlet_codes.slice(0, 60) + '…' : p.outlet_codes, cursor: !!p.cursor } : null;
        const body = await this._get('/outlets/stock', p, { profile: opts.profile, tag });
        return {
            as_of: body.as_of || null,
            outlets: Array.isArray(body.outlets) ? body.outlets : [],
            page: Object.assign({ page_size: p.page_size, returned: 0, next_cursor: null, has_more: false }, body.page || {}),
        };
    }

    /**
     * GET /products — danh mục SKU ACTIVE (OpenAPI §/products). params { updated_since, page_size (≤200), cursor }
     * → { as_of, products[]: {sku, external_sku, name, unit, unit_box, items_per_box, barcode, barcode_box,
     *     category_l1/l2/l3, brand, supplier, updated_at}, page }. opts { profile } — tra danh mục từ App dùng 'interactive'.
     */
    async products(params = {}, opts = {}) {
        const p = {};
        if (params.updated_since) p.updated_since = params.updated_since;
        p.page_size = Math.min(Math.max(parseInt(params.page_size, 10) || 200, 1), 200);
        if (params.cursor) p.cursor = params.cursor;
        const body = await this._get('/products', p, { profile: opts.profile, tag: { cursor: !!p.cursor } });
        return {
            as_of: body.as_of || null,
            products: Array.isArray(body.products) ? body.products : [],
            page: Object.assign({ page_size: p.page_size, returned: 0, next_cursor: null, has_more: false }, body.page || {}),
        };
    }

    /** Nút Test ở Providers: gọi /health. Màn Providers hiện `result.message` → phải có message (không thì toast rỗng). */
    async test() {
        // Nút Test chạy TRONG request HTTP → hồ sơ interactive (≤12s): lab không gọi ra được btcom26 mà dùng
        // batch là treo 60s → nginx 504, người dùng bấm Test "không thấy gì".
        const h = await this.health({ profile: 'interactive' });
        const ok = !!h.ok;
        return {
            ok, client: h.client || null, server_time: h.server_time || null, data_as_of: h.data_as_of || null, unmapped_sku_count: h.unmapped_sku_count,
            message: ok
                ? `Kết nối btcom26 OK — client ${h.client || '?'} · data_as_of ${h.data_as_of || '?'} · server_time ${h.server_time || '?'}`
                : `btcom26 trả ok=false: ${JSON.stringify(h)}`,
        };
    }
}

module.exports = Btcom26Provider;
