/**
 * lib/vnpost_stock_live.js — C3 (thiết kế lại 2026-09-07): tồn kho VNPOST GỌI THEO NHU CẦU.
 * BE là PROXY KHÔNG TRẠNG THÁI: App/web hỏi → BE gọi btcom26 /outlets/stock → trả về. KHÔNG lưu tồn
 * (không bảng, không job, không tombstone). Dữ liệu tồn duy nhất BE giữ = snapshot trong payload
 * kiểm tồn (rt_visit_step, báo cáo).
 * Đệm BỘ NHỚ theo external_code (Map trong process, TTL mặc định 5') chống gọi trùng, bảo vệ hạn mức
 * 60 req/phút của btcom26. `force=true` bỏ qua đệm. Lỗi btcom26 → trả cấu trúc { ok:false, reason }, KHÔNG ném.
 */
const moment = require('moment');

const DEFAULT_TTL_MS = 5 * 60 * 1000;
const BATCH = 200;
const PAGE_SIZE = 200;
const MAX_PAGES = 1000;

/** Đệm process-level: external_code → { at (ms), as_of, outlet } */
const _cache = new Map();

function clearCache() { _cache.clear(); }

function _now(opts) { return opts && opts.now ? opts.now() : Date.now(); }

/** Chuẩn hoá 1 item btcom26 → dòng trả App/web. qty giữ ÂM/0; null-able giữ null. */
function shapeItem(it) {
    const num = (v) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
    return {
        sku: String(it.sku), name: it.name || '', unit: it.unit || null, unit_box: it.unit_box || null,
        items_per_box: num(it.items_per_box), qty: num(it.qty) != null ? num(it.qty) : 0,
        barcode: it.barcode || null, category_l1: it.category_l1 || null, category_l2: it.category_l2 || null, category_l3: it.category_l3 || null,
        last_changed_at: it.last_changed_at || null,
    };
}

/** Mã lỗi btcom26 → reason cho App/web. */
function reasonOf(err) {
    const st = Number(err && err.status);
    if (st === 401 || st === 403) return 'upstream_auth';
    if (st === 429 || (err && err.code === 'rate_limited')) return 'rate_limited';
    if (err && err.code === 'timeout') return 'timeout'; // vượt ngân sách 12s của hồ sơ interactive
    return 'upstream_unavailable';
}

/**
 * Kéo tồn cho danh sách mã điểm (không đệm) — lô ≤200, cursor tới has_more=false (returned:0 vẫn tiếp).
 * @returns { as_of, byCode: {code → outlet} } ; ném lỗi provider (caller bọc).
 */
async function pullOutlets(provider, codes, opts = {}) {
    const profile = opts.profile || 'interactive'; // gọi theo nhu cầu trong request HTTP → ≤12s, không ngủ 60s (bug 504)
    const byCode = {};
    let asOf = null;
    for (let i = 0; i < codes.length; i += BATCH) {
        const batch = codes.slice(i, i + BATCH);
        let cursor = null;
        for (let page = 1; ; page += 1) {
            if (page > MAX_PAGES) throw Object.assign(new Error('btcom26 phân trang quá dài — cursor có thể lặp'), { status: 502 });
            const resp = await provider.outletsStock({ outlet_codes: batch, include_zero: true, page_size: PAGE_SIZE, cursor }, { profile });
            if (!asOf && resp.as_of) asOf = resp.as_of;
            for (const o of resp.outlets || []) {
                if (!o || o.outlet_code == null) continue;
                const code = String(o.outlet_code);
                const cur = byCode[code] || (byCode[code] = { outlet_code: code, outlet_name: o.outlet_name || null, outlet_type: o.outlet_type || null, status: o.status || null, has_shortage: false, items: [] });
                cur.has_shortage = cur.has_shortage || !!o.has_shortage;
                for (const it of o.items || []) if (it && it.sku != null) cur.items.push(shapeItem(it));
            }
            const pg = resp.page || {};
            if (!pg.has_more) break;
            if (!pg.next_cursor) throw Object.assign(new Error('btcom26 has_more=true nhưng thiếu next_cursor'), { status: 502 });
            cursor = pg.next_cursor;
        }
    }
    return { as_of: asOf, byCode };
}

/**
 * fetchStockFor(db, provider, customerIds, { ttlMs, force, now })
 * → { server_time, results: [{ customer, external_code, ok, as_of, cached, outlet_name, has_shortage, items[] } |
 *                            { customer, ok:false, reason, message?, request_id? }] }
 * reason: 'no_external_code' (KH không phải vnpost / thiếu mã) · 'upstream_auth' · 'rate_limited' · 'upstream_unavailable'.
 */
async function fetchStockFor(db, provider, customerIds, opts = {}) {
    const ttl = opts.ttlMs != null ? opts.ttlMs : DEFAULT_TTL_MS;
    const now = _now(opts);
    const ids = [...new Set((customerIds || []).map((x) => parseInt(x, 10)).filter((x) => x > 0))];
    const results = [];
    if (!ids.length) return { server_time: new Date(now).toISOString(), results, stats: { requested: 0, cached: 0, fetched: 0 } };

    const Ext = db.getModel('rt.customer.ext');
    const exts = await Ext.search([['customer', 'IN', ids], ['pos_type', '=', 'vnpost']], { fields: ['customer', 'external_code'], limit: 100000 });
    const codeByCustomer = {};
    for (const e of exts) {
        const code = e.external_code && String(e.external_code).trim();
        if (/^\d{6}$/.test(code || '')) codeByCustomer[e.customer] = code;
    }
    const need = [];
    const stats = { requested: ids.length, cached: 0, fetched: 0 };
    for (const id of ids) {
        const code = codeByCustomer[id];
        if (!code) { results.push({ customer: id, ok: false, reason: 'no_external_code', message: 'Điểm bán không phải VNPOST hoặc thiếu Mã điểm VNPOST (6 số)' }); continue; }
        const hit = !opts.force && _cache.get(code);
        if (hit && now - hit.at < ttl) { stats.cached += 1; results.push(Object.assign({ customer: id, external_code: code, ok: true, cached: true, as_of: hit.as_of }, hit.outlet)); continue; }
        need.push({ customer: id, code });
    }
    if (need.length) {
        const codes = [...new Set(need.map((n) => n.code))];
        let pulled = null;
        let error = null;
        try {
            pulled = await pullOutlets(provider, codes, { profile: opts.profile || 'interactive' });
            stats.fetched = codes.length;
        } catch (e) {
            error = e;
        }
        for (const n of need) {
            if (error) {
                results.push({ customer: n.customer, external_code: n.code, ok: false, reason: reasonOf(error), message: error.message, request_id: error.request_id || null, status: error.status || null, reset_sec: error.reset_sec || null });
                continue;
            }
            // Điểm không có trong response = không có dòng tồn → ok, items rỗng (vẫn đệm để không hỏi lại trong TTL).
            const outlet = pulled.byCode[n.code] || { outlet_code: n.code, outlet_name: null, outlet_type: null, status: null, has_shortage: false, items: [] };
            const entry = { outlet_name: outlet.outlet_name, outlet_type: outlet.outlet_type, status: outlet.status, has_shortage: outlet.has_shortage, items: outlet.items };
            _cache.set(n.code, { at: now, as_of: pulled.as_of, outlet: entry });
            results.push(Object.assign({ customer: n.customer, external_code: n.code, ok: true, cached: false, as_of: pulled.as_of }, entry));
        }
    }
    return { server_time: new Date(now).toISOString(), results, stats };
}

/** Provider btcom26 từ Providers (sys.service.provider). Không có/chưa cấu hình → ném lỗi rõ. */
async function getBtcom26Provider(db) {
    const SP = db.getModel('sys.service.provider');
    const p = await SP.get_provider('btcom26');
    if (!p) throw new Error('Chưa tạo provider btcom26 — System → Settings → Providers → "btcom26 — tồn kho VNPOST"');
    if (!p.isConfigured()) throw new Error('Provider btcom26 chưa có baseUrl/apiKey');
    return p;
}

/** Tóm tắt kết quả cho log (không lộ dữ liệu). */
function summarize(r) {
    const ok = r.results.filter((x) => x.ok);
    const err = r.results.filter((x) => !x.ok);
    return {
        requested: r.stats.requested, ok: ok.length, cached: r.stats.cached, fetched: r.stats.fetched,
        rows: ok.reduce((a, x) => a + (x.items ? x.items.length : 0), 0),
        errors: err.reduce((m, x) => { m[x.reason] = (m[x.reason] || 0) + 1; return m; }, {}),
        as_of: (ok.find((x) => x.as_of) || {}).as_of || null,
        at: moment().toISOString(),
    };
}

module.exports = { fetchStockFor, pullOutlets, getBtcom26Provider, summarize, clearCache, shapeItem, reasonOf, DEFAULT_TTL_MS, _cache };
