/**
 * lib/vnpost_catalog.js — Danh mục SKU btcom26 (/products) đệm BỘ NHỚ 6 giờ (73A).
 * Dùng cho App: sale thêm dòng kiểm tồn NGOÀI danh sách tồn của điểm, chọn từ danh mục khi có mạng.
 * - Nạp toàn bộ SKU ACTIVE MỘT LẦN (≈2.7k dòng ≈ 14 trang, profile interactive từng trang, ngân sách tổng ≤60s).
 * - Nạp NỀN: request đầu khi chưa có bản nào → trả { warming:true, items:[] } ngay, không chờ.
 * - Hết TTL → nạp lại nền, trong lúc đó vẫn trả bản cũ; nạp lỗi → giữ bản cũ (nếu có), ghi error.
 * - Tìm: bỏ dấu + lowercase + gộp khoảng trắng; khớp `name` chứa chuỗi HOẶC `sku` bắt đầu bằng; xếp:
 *   khớp SKU → tên bắt đầu bằng → tên chứa.
 */
const { stripDiacritics } = require('./import_points');

const TTL_MS = 6 * 60 * 60 * 1000;
const LOAD_BUDGET_MS = 60 * 1000;
const PAGE_SIZE = 200;
const MAX_PAGES = 200;

/** Trạng thái process-level (1 bản cho mọi request). */
const state = { items: null, loadedAt: 0, asOf: null, loading: null, error: null, loadCount: 0 };

function reset() { state.items = null; state.loadedAt = 0; state.asOf = null; state.loading = null; state.error = null; state.loadCount = 0; }

function norm(s) {
    return stripDiacritics(String(s == null ? '' : s)).toLowerCase().replace(/\s+/g, ' ').trim();
}

function shapeProduct(p) {
    const num = (v) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
    const name = p.name || '';
    return {
        sku: String(p.sku), name, unit: p.unit || null, unit_box: p.unit_box || null, items_per_box: num(p.items_per_box),
        barcode: p.barcode || null, category_l1: p.category_l1 || null, category_l2: p.category_l2 || null, category_l3: p.category_l3 || null,
        brand: p.brand || null, supplier: p.supplier || null,
        _name: norm(name), _sku: String(p.sku).toLowerCase(),
    };
}

/** Kéo toàn bộ /products theo cursor (ném lỗi provider). */
async function pullAll(provider, opts = {}) {
    const now = opts.now || Date.now;
    const started = now();
    const out = [];
    let cursor = null;
    let asOf = null;
    for (let page = 1; ; page += 1) {
        if (page > MAX_PAGES) throw Object.assign(new Error('btcom26 /products phân trang quá dài'), { code: 'timeout' });
        if (now() - started > LOAD_BUDGET_MS) throw Object.assign(new Error(`Nạp danh mục btcom26 quá ${LOAD_BUDGET_MS / 1000}s`), { code: 'timeout' });
        const resp = await provider.products({ page_size: PAGE_SIZE, cursor }, { profile: 'interactive' });
        if (!asOf && resp.as_of) asOf = resp.as_of;
        for (const p of resp.products || []) if (p && p.sku != null) out.push(shapeProduct(p));
        const pg = resp.page || {};
        if (!pg.has_more) break;
        if (!pg.next_cursor) throw Object.assign(new Error('btcom26 /products has_more=true nhưng thiếu next_cursor'), { status: 502 });
        cursor = pg.next_cursor;
    }
    return { items: out, asOf };
}

/** Kích hoạt nạp nền nếu chưa có ai đang nạp. Trả promise (không bắt buộc await). */
function startLoad(provider, opts = {}) {
    if (state.loading) return state.loading;
    const now = opts.now || Date.now;
    state.loading = (async () => {
        try {
            const r = await pullAll(provider, opts);
            state.items = r.items; state.asOf = r.asOf; state.loadedAt = now(); state.error = null; state.loadCount += 1;
            if (opts.log) opts.log.info({ items: r.items.length, as_of: r.asOf }, 'vnpost_catalog nạp danh mục btcom26');
        } catch (e) {
            state.error = { message: e.message, code: e.code || null, status: e.status || null, request_id: e.request_id || null, at: now() };
            if (opts.log) opts.log.warn({ err: e.message, code: e.code, status: e.status, request_id: e.request_id }, 'vnpost_catalog nạp danh mục thất bại — giữ bản cũ');
        } finally {
            state.loading = null;
        }
    })();
    return state.loading;
}

/**
 * Lấy danh mục (đệm 6h). opts { now, ttlMs, wait: bool (test: chờ nạp xong), log }.
 * → { items, warming, as_of, loaded_at, error }.
 */
async function getCatalog(provider, opts = {}) {
    const now = opts.now || Date.now;
    const ttl = opts.ttlMs != null ? opts.ttlMs : TTL_MS;
    const fresh = state.items && now() - state.loadedAt < ttl;
    if (!fresh) {
        const p = startLoad(provider, opts);
        if (opts.wait || !state.items) {
            if (opts.wait) await p;
        }
    }
    const warming = !state.items;
    return { items: state.items || [], warming, as_of: state.asOf, loaded_at: state.loadedAt || null, error: state.error };
}

/** Tìm trong danh mục đã shape. q < 2 ký tự → []. */
function searchCatalog(items, q, limit) {
    const nq = norm(q);
    if (nq.length < 2) return [];
    const lim = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 50);
    const sq = nq.replace(/\s+/g, '');
    const hits = [];
    for (const it of items || []) {
        let rank = null;
        if (it._sku.startsWith(sq)) rank = 0;
        else if (it._name.startsWith(nq)) rank = 1;
        else if (it._name.includes(nq)) rank = 2;
        if (rank !== null) hits.push({ rank, it });
    }
    hits.sort((a, b) => a.rank - b.rank || a.it._name.localeCompare(b.it._name, 'vi'));
    return hits.slice(0, lim).map(({ it }) => ({ sku: it.sku, name: it.name, unit: it.unit, unit_box: it.unit_box, items_per_box: it.items_per_box, barcode: it.barcode, category_l3: it.category_l3 }));
}

/**
 * Cho endpoint: { q, limit } → { ok:true, warming?, as_of, items } | { ok:false, reason, message } (nạp đầu lỗi, chưa có bản nào).
 */
async function searchProducts(provider, { q, limit }, opts = {}) {
    const cat = await getCatalog(provider, opts);
    if (cat.warming) {
        if (cat.error) {
            const e = cat.error;
            const reason = e.status === 401 || e.status === 403 ? 'upstream_auth' : (e.code === 'rate_limited' ? 'rate_limited' : (e.code === 'timeout' ? 'timeout' : 'upstream_unavailable'));
            return { ok: false, reason, message: e.message, request_id: e.request_id || null, items: [] };
        }
        return { ok: true, warming: true, as_of: null, items: [] };
    }
    return { ok: true, as_of: cat.as_of, stale: !!cat.error, items: searchCatalog(cat.items, q, limit) };
}

module.exports = { getCatalog, searchCatalog, searchProducts, pullAll, startLoad, norm, reset, state, TTL_MS };
