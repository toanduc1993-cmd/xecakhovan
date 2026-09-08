const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const cat = require('../lib/vnpost_catalog');
const RtMobile = require('../models/rt.mobile');
const { makeMockBtcom26, product } = require('./mock/btcom26');

/** 73A Việc 1 — client /products + đệm danh mục 6h + rt.mobile.vnpost_products. */
const logger = { info() {}, debug() {}, warn() {}, error() {} };
const PAGES = [
    { products: [product({ sku: 'BOTCANH01', name: 'Bột canh Hải Châu 200g' }), product({ sku: '0311B', name: 'Javel Polar Bear 300g' })], page: { has_more: true } },
    { products: [], page: { returned: 0, has_more: true } }, // trang rỗng vẫn tiếp
    { products: [product({ sku: 'BOTCANH02', name: 'Bột canh i-ốt 400g' }), product({ sku: 'MI01', name: 'Mì Hảo Hảo tôm chua cay' }), product({ sku: 'DAUAN', name: 'Dầu ăn Neptune 1L bột' })], page: { has_more: false } },
];
const stockCalls = (mock) => mock.calls.filter((c) => c.path.endsWith('/products')).length;

describe('provider.products — cursor tới has_more=false, profile', () => {
    it('3 trang → 5 SP, trang rỗng vẫn tiếp, page_size 200, profile interactive không ngủ 60s', async () => {
        const mock = makeMockBtcom26({ productPages: PAGES });
        const r = await cat.pullAll(mock.provider());
        assert.equal(r.items.length, 5);
        assert.equal(stockCalls(mock), 3);
        assert.equal(mock.calls[0].query.page_size, '200');
        assert.equal(r.items[0]._name, 'bot canh hai chau 200g');
    });
});

describe('getCatalog — đệm 6h + warming', () => {
    beforeEach(() => cat.reset());
    it('🔺 lần đầu chưa có bản → warming:true + items rỗng, nạp nền; sau khi nạp xong 2 lần gọi trong 6h → 1 lượt kéo', async () => {
        const mock = makeMockBtcom26({ productPages: PAGES });
        const p = mock.provider();
        let now = 0;
        const first = await cat.getCatalog(p, { now: () => now });
        assert.equal(first.warming, true);
        assert.deepEqual(first.items, []);
        await cat.state.loading; // chờ nạp nền xong (test)
        const a = await cat.getCatalog(p, { now: () => now });
        assert.equal(a.warming, false);
        assert.equal(a.items.length, 5);
        now += 5 * 60 * 60 * 1000;
        await cat.getCatalog(p, { now: () => now });
        assert.equal(stockCalls(mock), 3); // vẫn 1 lượt kéo (3 trang)
        now += 2 * 60 * 60 * 1000; // hết TTL → nạp lại nền, vẫn trả bản cũ ngay
        const stale = await cat.getCatalog(p, { now: () => now });
        assert.equal(stale.items.length, 5);
        await cat.state.loading;
        assert.equal(stockCalls(mock), 6);
    });
    it('nạp lỗi (500 liên tục) → warming + error → searchProducts trả ok:false reason; đã có bản cũ thì giữ bản cũ', async () => {
        const bad = makeMockBtcom26({ scenario: { failProducts: [1, 2, 3, 4].map((at) => ({ at, status: 500, request_id: 'req_cat' })) } });
        const r = await cat.searchProducts(bad.provider(), { q: 'bot' }, { wait: true });
        assert.deepEqual([r.ok, r.reason, r.request_id], [false, 'upstream_unavailable', 'req_cat']);
        // có bản cũ rồi → nạp lại lỗi vẫn trả bản cũ (stale)
        cat.reset();
        const good = makeMockBtcom26({ productPages: PAGES });
        await cat.getCatalog(good.provider(), { wait: true });
        const now = Date.now() + 7 * 3600 * 1000;
        const r2 = await cat.searchProducts(bad.provider(), { q: 'bot canh' }, { wait: true, now: () => now });
        assert.equal(r2.ok, true);
        assert.equal(r2.stale, true);
        assert.ok(r2.items.length >= 2);
    });
});

describe('searchCatalog — bỏ dấu, SKU trước, tên bắt đầu rồi chứa', () => {
    const items = PAGES.flatMap((p) => p.products).map((p) => ({ ...p, _name: cat.norm(p.name), _sku: p.sku.toLowerCase() }));
    it('q="bot canh" khớp "Bột canh…" (bắt đầu) trước "Dầu ăn … bột" (chứa); q="BOTCANH0" khớp SKU', () => {
        const r = cat.searchCatalog(items, '  Bột   CANH ', 20);
        assert.deepEqual(r.map((x) => x.sku), ['BOTCANH01', 'BOTCANH02']);
        const s = cat.searchCatalog(items, 'BOTCANH0', 20);
        assert.deepEqual(s.map((x) => x.sku), ['BOTCANH01', 'BOTCANH02']);
        const b = cat.searchCatalog(items, 'bot', 20);
        assert.equal(b[b.length - 1].sku, 'DAUAN'); // chứa → cuối
        assert.ok(!('_name' in r[0]) && 'category_l3' in r[0]);
    });
    it('q < 2 ký tự → []; limit tối đa 50, mặc định 20', () => {
        assert.deepEqual(cat.searchCatalog(items, 'b', 20), []);
        assert.deepEqual(cat.searchCatalog(items, '', 20), []);
        const many = Array.from({ length: 80 }, (_, i) => ({ sku: 'S' + i, name: 'Kẹo ' + i, _name: 'keo ' + i, _sku: 's' + i }));
        assert.equal(cat.searchCatalog(many, 'keo').length, 20);
        assert.equal(cat.searchCatalog(many, 'keo', 999).length, 50);
    });
});

describe('rt.mobile.vnpost_products', () => {
    beforeEach(() => cat.reset());
    function make(provider) {
        const db = { pool: {}, app: { logger, getContext: () => ({}) }, getModel: (n) => (n === 'sys.service.provider' ? { get_provider: async () => provider } : { columns: [], tableName: 'x' }) };
        const m = new RtMobile(db); m.context = { user: { id: 7 } }; return m;
    }
    it('warming lần đầu; sau nạp → items; q ngắn → []; chưa cấu hình provider → upstream_auth', async () => {
        const mock = makeMockBtcom26({ productPages: PAGES });
        const m = make(mock.provider());
        const w = await m.vnpost_products({ q: 'bot canh' });
        assert.deepEqual([w.ok, w.warming, w.items], [true, true, []]);
        await cat.state.loading;
        const r = await m.vnpost_products({ q: 'bot canh', limit: 1 });
        assert.equal(r.items.length, 1);
        assert.equal(r.items[0].sku, 'BOTCANH01');
        assert.deepEqual((await m.vnpost_products({ q: 'b' })).items, []);
        const none = make(null);
        const e = await none.vnpost_products({ q: 'bot' });
        assert.deepEqual([e.ok, e.reason], [false, 'upstream_auth']);
    });
});
