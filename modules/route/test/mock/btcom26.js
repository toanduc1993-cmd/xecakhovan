/**
 * Mock btcom26 (dựng từ docs/dms-plan/btcom26/ext-v1.openapi.yaml) — KHÔNG cần mạng.
 * Tạo hàm `_http(url, cfg)` tiêm vào provider btcom26: trả { status, headers, data } theo kịch bản.
 *
 * makeMockBtcom26({ apiKey, health, stockPages, scenario }) →
 *   { http, calls, provider(opts) }
 *   - stockPages: mảng trang cho /outlets/stock, mỗi trang { as_of?, outlets[], page:{returned,next_cursor,has_more} }
 *     (có thể mô phỏng trang returned:0 + has_more:true). Cursor = chỉ số trang ("c1","c2"…).
 *   - scenario.fail: [{ at: <thứ tự request /outlets/stock (1-based)>, status: 429|500, headers?, once?: true }]
 *   - scenario.byOutletCodes: nếu true, lọc outlets theo outlet_codes trong query (mô phỏng server).
 *   - productPages: mảng trang cho /products, mỗi trang { as_of?, products[], page? } (cursor "p1","p2"…);
 *     scenario.failProducts: [{ at, status, once?, reset?, request_id? }] như fail nhưng cho /products.
 */
const SAMPLE_ITEM = {
    sku: '0311B', external_sku: null, name: 'Javel Polar Bear 300g (12 chai/thùng)', unit: 'Chai', unit_box: 'Thùng',
    items_per_box: 12, barcode: '8936123811112', barcode_box: null,
    category_l1: 'Chăm sóc gia đình', category_l2: 'Tẩy rửa gia dụng', category_l3: 'Tẩy đồ, tẩy quần áo, nước xịt là',
    qty: 12, last_changed_at: '2026-08-15T12:15:25+07:00',
};

function item(over) { return Object.assign({}, SAMPLE_ITEM, over || {}); }
function outlet(code, items, over) {
    return Object.assign({ outlet_code: code, outlet_name: 'Điểm ' + code, outlet_type: 'VHX', status: 'ACTIVE', has_shortage: items.some((i) => Number(i.qty) < 0), items }, over || {});
}

function makeMockBtcom26(fx = {}) {
    const apiKey = fx.apiKey || 'btc_test';
    const health = Object.assign({ ok: true, client: 'DMS', server_time: '2026-09-07T09:56:26+07:00', data_as_of: '2026-09-07T09:16:34+07:00', unmapped_sku_count: 286 }, fx.health || {});
    const pages = fx.stockPages || [{ outlets: [outlet('448710', [item()])], page: { returned: 1, next_cursor: null, has_more: false } }];
    const scenario = fx.scenario || {};
    const calls = [];
    let stockCalls = 0;
    let productCalls = 0;
    const fired = new Set();
    const firedP = new Set();
    const rl = (remaining, reset) => ({ 'RateLimit-Limit': '60', 'RateLimit-Remaining': String(remaining), 'RateLimit-Reset': String(reset) });
    const err = (status, code, message, request_id) => ({ status, headers: rl(59, 30), data: { error: { code, message, request_id: request_id || 'req_' + status } } });

    async function http(url, cfg) {
        const u = new URL(url);
        calls.push({ url, path: u.pathname, query: Object.fromEntries(u.searchParams.entries()), headers: cfg && cfg.headers });
        const key = cfg && cfg.headers && cfg.headers['X-API-Key'];
        if (key !== apiKey) return err(401, 'unauthorized', 'API key không hợp lệ');
        if (u.pathname.endsWith('/health')) return { status: 200, headers: rl(59, 30), data: health };
        if (u.pathname.endsWith('/outlets/stock')) {
            stockCalls += 1;
            for (const f of scenario.fail || []) {
                if (f.at === stockCalls && !(f.once && fired.has(f.at))) {
                    fired.add(f.at);
                    if (f.once) stockCalls -= 1; // lần gọi lại sẽ là cùng thứ tự → trả trang thật
                    if (f.status === 429) return { status: 429, headers: Object.assign(rl(0, f.reset != null ? f.reset : 2), f.headers || {}), data: { error: { code: 'rate_limited', message: 'Vượt hạn mức', request_id: 'req_429' } } };
                    return err(f.status || 500, f.code || 'internal', f.message || 'Lỗi hệ thống', f.request_id || 'req_500_abc');
                }
            }
            const cursor = u.searchParams.get('cursor');
            const idx = cursor ? parseInt(String(cursor).replace(/^c/, ''), 10) : 0;
            const pg = pages[idx];
            if (!pg) return err(400, 'invalid_param', 'cursor hỏng');
            let outlets = pg.outlets || [];
            if (scenario.byOutletCodes && u.searchParams.get('outlet_codes')) {
                const codes = new Set(u.searchParams.get('outlet_codes').split(','));
                outlets = outlets.filter((o) => codes.has(o.outlet_code));
            }
            const hasMore = pg.page ? !!pg.page.has_more : idx < pages.length - 1;
            return {
                status: 200, headers: rl(59 - stockCalls, 30),
                data: {
                    as_of: pg.as_of || health.server_time,
                    unit_note: 'qty là đơn vị lẻ (unit).',
                    outlets,
                    page: { page_size: 200, returned: pg.page && pg.page.returned != null ? pg.page.returned : outlets.reduce((a, o) => a + (o.items || []).length, 0), next_cursor: hasMore ? (pg.page && pg.page.next_cursor) || ('c' + (idx + 1)) : null, has_more: hasMore },
                },
            };
        }
        if (u.pathname.endsWith('/products')) {
            productCalls += 1;
            for (const f of scenario.failProducts || []) {
                if (f.at === productCalls && !(f.once && firedP.has(f.at))) {
                    firedP.add(f.at);
                    if (f.once) productCalls -= 1;
                    if (f.status === 429) return { status: 429, headers: rl(0, f.reset != null ? f.reset : 2), data: { error: { code: 'rate_limited', message: 'Vượt hạn mức', request_id: 'req_429p' } } };
                    return err(f.status || 500, f.code || 'internal', f.message || 'Lỗi hệ thống', f.request_id || 'req_500p');
                }
            }
            const pages = fx.productPages || [{ products: [], page: { has_more: false } }];
            const cursor = u.searchParams.get('cursor');
            const idx = cursor ? parseInt(String(cursor).replace(/^p/, ''), 10) : 0;
            const pg = pages[idx];
            if (!pg) return err(400, 'invalid_param', 'cursor hỏng');
            const hasMore = pg.page ? !!pg.page.has_more : idx < pages.length - 1;
            const products = pg.products || [];
            return { status: 200, headers: rl(59 - productCalls, 30), data: { as_of: pg.as_of || health.server_time, products, page: { page_size: 200, returned: pg.page && pg.page.returned != null ? pg.page.returned : products.length, next_cursor: hasMore ? (pg.page && pg.page.next_cursor) || ('p' + (idx + 1)) : null, has_more: hasMore } } };
        }
        return err(404, 'not_found', 'Sai đường dẫn');
    }

    function provider(opts = {}) {
        const Btcom26 = require('../../../system/providers/btcom26');
        return new Btcom26({ baseUrl: 'https://mock.btcom26/api/ext/v1', apiKey: opts.apiKey || apiKey, _http: http, _sleep: opts._sleep || (async () => {}), _retryDelayMs: 0, ...opts });
    }

    return { http, calls, provider, item, outlet, product, get stockCalls() { return stockCalls; }, get productCalls() { return productCalls; } };
}

const SAMPLE_PRODUCT = { sku: '0512B', external_sku: null, name: 'Bột canh Hải Châu 200g (40 gói/thùng)', unit: 'Gói', unit_box: 'Thùng', items_per_box: 40, barcode: '8934567000123', barcode_box: null, category_l1: 'Thực phẩm', category_l2: 'Gia vị', category_l3: 'Bột canh', brand: 'Hải Châu', supplier: 'Hải Châu', updated_at: '2026-08-01T00:00:00+07:00' };
function product(over) { return Object.assign({}, SAMPLE_PRODUCT, over || {}); }

module.exports = { makeMockBtcom26, item, outlet, product, SAMPLE_ITEM, SAMPLE_PRODUCT };
