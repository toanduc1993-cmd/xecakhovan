const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const SalePrice = require('../models/sale.price');
const SalePriceItem = require('../models/sale.price.item');

const logger = { info() {}, debug() {}, warn() {}, error() {} };

/**
 * db giả: getModel trả các model stub theo tên; base Model constructor gọi getModel để
 * resolve relationship — thiếu thì throw (constructor bắt & bỏ qua). utils.evalPrefix giả
 * cho products(). publish/log no-op.
 */
function makeDb(models) {
    const db = {
        pool: {},
        app: { logger, getContext: () => ({ user: { id: 1, username: 'tester', party_id: 99 } }) },
        publish() {},
        log() {},
        utils: { evalPrefix: (domains, values) => ({ text: '1=1', values: values || [] }) },
        getModel: (n) => {
            const m = models[n];
            if (!m) throw new Error('no model ' + n);
            if (!m.columns) m.columns = [];
            if (!m.tableName) m.tableName = n.replace(/\./g, '_');
            if (!m.name) m.name = n;
            return m;
        },
    };
    return db;
}

// Stub bảng sale.price.tier hỗ trợ search theo [sale_price_item=..][min_qty<=..].
function makeTierStore(rows) {
    return {
        _rows: rows.slice(),
        async search(domains, opts) {
            let out = this._rows.slice();
            let qtyMax = null;
            for (const d of (domains || [])) {
                if (Array.isArray(d) && d[0] === 'min_qty' && d[1] === '<=') qtyMax = parseFloat(d[2]);
            }
            if (qtyMax != null) out = out.filter((r) => parseFloat(r.min_qty) <= qtyMax);
            out.sort((a, b) => parseFloat(b.min_qty) - parseFloat(a.min_qty)); // DESC như query
            if (opts && opts.limit) out = out.slice(0, opts.limit);
            return out;
        },
    };
}

describe('[SalePrice] resolve_tier_price chọn đúng bậc theo số lượng', () => {
    function make(tiers, tierItems, unitRows) {
        const models = {
            'sale.price.tier': makeTierStore(tiers),
            'sale.price.tier.item': { async search(d) {
                const tid = d[0][2];
                return (tierItems || []).filter((t) => t.sale_price_tier === tid);
            } },
            'res.unit': {
                async first(d) { const id = d[0][2]; return (unitRows || []).find((u) => u.id === id) || null; },
                to_base_quantity(u, q) { return (u && u.factor > 1) ? q * u.factor : q; },
            },
        };
        const sp = new SalePrice(makeDb(models));
        return sp;
    }

    it('dưới bậc nhỏ nhất → giá cơ sở (sale_price_item.price)', async () => {
        const sp = make([{ id: 10, sale_price_item: 1, min_qty: 2, price: 9000 }]);
        const r = await sp.resolve_tier_price({ id: 1, price: 10000 }, 1);
        assert.equal(r.price, 10000);
        assert.equal(r.tier_id, null);
    });

    it('đúng/vượt bậc → giá bậc; chọn bậc min_qty lớn nhất mà <= qty', async () => {
        const sp = make([
            { id: 10, sale_price_item: 1, min_qty: 2, price: 9000 },
            { id: 11, sale_price_item: 1, min_qty: 5, price: 8000 },
        ]);
        assert.equal((await sp.resolve_tier_price({ id: 1, price: 10000 }, 2)).price, 9000);
        assert.equal((await sp.resolve_tier_price({ id: 1, price: 10000 }, 4)).price, 9000);
        assert.equal((await sp.resolve_tier_price({ id: 1, price: 10000 }, 5)).price, 8000);
        assert.equal((await sp.resolve_tier_price({ id: 1, price: 10000 }, 999)).price, 8000);
    });

    it('combo: trả breakdown thành phần của bậc', async () => {
        const sp = make(
            [{ id: 20, sale_price_item: 7, min_qty: 2, price: 15000 }],
            [{ sale_price_tier: 20, item: 101, price: 5000 }, { sale_price_tier: 20, item: 102, price: 2500 }],
        );
        const r = await sp.resolve_tier_price({ id: 7, price: 16000 }, 3);
        assert.equal(r.price, 15000);
        assert.ok(Array.isArray(r.breakdown));
        assert.equal(r.breakdown.length, 2);
        assert.equal(r.breakdown.find((b) => b.item === 101).price, 5000);
    });

    it('không có bậc/qty âm → giá cơ sở, không lỗi', async () => {
        const sp = make([]);
        assert.equal((await sp.resolve_tier_price({ id: 1, price: 500 }, 3)).price, 500);
        assert.equal((await sp.resolve_tier_price({ id: 1, price: 500 }, -1)).price, 500);
    });

    it('bậc có ĐƠN VỊ (thùng=15) → giá quy về 1 ĐVCB = price / 15', async () => {
        // min_qty lưu theo ĐVCB (150 = 10 thùng); price 290000/thùng → 19333.33.../ĐVCB
        const sp = make(
            [{ id: 30, sale_price_item: 1, min_qty: 150, price: 290000, unit: 7 }],
            null,
            [{ id: 7, factor: 15 }],
        );
        const r = await sp.resolve_tier_price({ id: 1, price: 300000 }, 150);
        assert.ok(Math.abs(r.price - 290000 / 15) < 0.001);
    });
});

describe('[SalePrice] resolve_combo_item_prices — giá thành phần theo bảng giá', () => {
    function make({ comboSpi, tierRows, tierItems, componentPrices } = {}) {
        const models = {
            'sale.price.item': {
                async first() { return comboSpi || null; },
                async search() { return componentPrices || []; },
            },
            'sale.price.tier': makeTierStore(tierRows || []),
            'sale.price.tier.item': { async search(d) {
                const tid = d[0][2];
                return (tierItems || []).filter((t) => t.sale_price_tier === tid);
            } },
        };
        return new SalePrice(makeDb(models));
    }
    // product_combo rows: item, price (=product_combo.price), quantity (ĐVCB), qty_unit (ĐVT)
    const COMPONENTS = [
        { item: 101, price: 50, quantity: 2, qty_unit: 2 },
        { item: 102, price: 30, quantity: 1, qty_unit: 1 },
    ];

    it('không có bảng giá → giữ product_combo.price', async () => {
        const sp = make();
        const m = await sp.resolve_combo_item_prices(0, 5, 1, COMPONENTS);
        assert.equal(m[101], 50);
        assert.equal(m[102], 30);
    });

    it('thành phần có trong bảng giá → dùng giá bảng giá (× factor=quantity/qty_unit)', async () => {
        // 101 trong bảng giá base=20, factor=2/2=1 → 20; 102 KHÔNG có → fallback 30
        const sp = make({ componentPrices: [{ product: 101, price: 20 }] });
        const m = await sp.resolve_combo_item_prices(9, 5, 1, COMPONENTS);
        assert.equal(m[101], 20);
        assert.equal(m[102], 30);
    });

    it('quy đổi ĐVCB→ĐVT khi qty_unit ≠ quantity (factor > 1)', async () => {
        // quantity=6, qty_unit=2 → factor=3; base=20 → 60
        const comps = [{ item: 101, price: 50, quantity: 6, qty_unit: 2 }];
        const sp = make({ componentPrices: [{ product: 101, price: 20 }] });
        const m = await sp.resolve_combo_item_prices(9, 5, 1, comps);
        assert.equal(m[101], 60);
    });

    it('ưu tiên bậc thang combo hơn giá bảng giá thành phần', async () => {
        // combo có bậc (min_qty=0) với breakdown 101→15; bảng giá TP 101=20 → chọn 15
        const sp = make({
            comboSpi: { id: 9, price: 100 },
            tierRows: [{ id: 20, sale_price_item: 9, min_qty: 0, price: 15 }],
            tierItems: [{ sale_price_tier: 20, item: 101, price: 15 }],
            componentPrices: [{ product: 101, price: 20 }],
        });
        const m = await sp.resolve_combo_item_prices(9, 5, 3, COMPONENTS);
        assert.equal(m[101], 15); // bậc thang thắng
    });
});

describe('[SalePriceItem] write_tiers validate + tính giá combo', () => {
    function make({ product, components, unitRows } = {}) {
        const captured = { tiers: [], tierItems: [], removed: 0 };
        const models = {
            product: { async findById() { return product || { id: 5, is_combo: false }; } },
            'product.combo': { async search() { return components || []; } },
            'sale.price.tier': {
                async remove() { captured.removed += 1; },
                async write(a) { const row = Object.assign({ id: 900 + captured.tiers.length }, a); captured.tiers.push(row); return row; },
            },
            'sale.price.tier.item': { async write(a) { captured.tierItems.push(a); return a; } },
            'sale.price.storer': { async search() { return []; } },
            'wh.storer.user': { async search() { return []; } },
            'res.unit': {
                async search() { return unitRows || []; },
                to_base_quantity(u, q) { return (u && u.factor > 1) ? q * u.factor : q; },
            },
        };
        const item = new SalePriceItem(makeDb(models));
        item.context = { user: { id: 1, username: 'tester', party_id: 99 } };
        item.findById = async () => ({ id: 3, product: (product && product.id) || 5, sale_price: 2 });
        item._assert_storer_access = async () => {};
        item._write = async (a) => { captured.itemWrite = a; return { meta: { row_count: 1 } }; };
        item.pool = { connect: async () => ({ query: async () => {}, emit() {}, release() {} }) };
        item._captured = captured;
        return item;
    }

    it('SP thường: ghi bậc, giá lấy từ price nhập', async () => {
        const item = make({ product: { id: 5, is_combo: false } });
        const r = await item.write_tiers({ sale_price_item: 3, tiers: [{ min_qty: 2, price: 9000 }, { min_qty: 5, price: 8000 }] });
        assert.equal(r.tiers, 2);
        assert.equal(item._captured.tiers[0].price, 9000);
        assert.equal(item._captured.tiers[1].min_qty, 5);
    });

    it('SP thường CHỌN ĐƠN VỊ: min_qty quy về ĐVCB, giá lưu theo đơn vị + unit', async () => {
        // thùng id=7 factor=15; nhập "từ 10 thùng" → min_qty base = 150; price 290000/thùng lưu nguyên
        const item = make({ product: { id: 5, is_combo: false }, unitRows: [{ id: 7, factor: 15 }] });
        const r = await item.write_tiers({ sale_price_item: 3, tiers: [{ min_qty: 10, price: 290000, unit: 7 }] });
        assert.equal(r.tiers, 1);
        assert.equal(item._captured.tiers[0].min_qty, 150);
        assert.equal(item._captured.tiers[0].price, 290000);
        assert.equal(item._captured.tiers[0].unit, 7);
    });

    it('CHO PHÉP bậc min_qty = 0 (regression: trước đây báo thành công nhưng không lưu)', async () => {
        const item = make({ product: { id: 5, is_combo: false } });
        const r = await item.write_tiers({ sale_price_item: 3, tiers: [{ min_qty: 0, price: 100 }] });
        assert.equal(r.tiers, 1);
        assert.equal(item._captured.tiers[0].min_qty, 0);
        assert.equal(item._captured.tiers[0].price, 100);
    });

    it('reject min_qty < 0', async () => {
        const item = make();
        await assert.rejects(() => item.write_tiers({ sale_price_item: 3, tiers: [{ min_qty: -1, price: 100 }] }), /Số lượng bậc/);
    });

    it('reject min_qty rỗng/NaN', async () => {
        const item = make();
        await assert.rejects(() => item.write_tiers({ sale_price_item: 3, tiers: [{ min_qty: '', price: 100 }] }), /Số lượng bậc/);
    });

    it('reject trùng min_qty', async () => {
        const item = make();
        await assert.rejects(() => item.write_tiers({ sale_price_item: 3, tiers: [{ min_qty: 2, price: 100 }, { min_qty: 2, price: 90 }] }), /Trùng số lượng/);
    });

    const COMBO2 = [
        { item: 101, qty_unit: 2, quantity: 2 },
        { item: 102, qty_unit: 1, quantity: 1 },
    ];

    it('combo: giá CƠ BẢN → lưu bậc min_qty=0 + cập nhật giá dòng combo = Σ', async () => {
        const item = make({ product: { id: 5, is_combo: true }, components: COMBO2 });
        // base: 101=5000, 102=2500 → 5000*2 + 2500*1 = 12500
        const r = await item.write_tiers({
            sale_price_item: 3,
            base_items: [{ item: 101, price: 5000 }, { item: 102, price: 2500 }],
        });
        assert.equal(r.tiers, 1);
        assert.equal(item._captured.tiers[0].min_qty, 0);
        assert.equal(item._captured.tiers[0].price, 12500);
        assert.equal(item._captured.tierItems.length, 2);
        // giá dòng combo được cập nhật = Σ giá cơ bản
        assert.equal(item._captured.itemWrite.price, 12500);
    });

    it('combo: base + bậc thang (min_qty>0) → 2 bậc, base ở min_qty=0', async () => {
        const item = make({ product: { id: 5, is_combo: true }, components: COMBO2 });
        const r = await item.write_tiers({
            sale_price_item: 3,
            base_items: [{ item: 101, price: 5000 }, { item: 102, price: 2500 }],
            tiers: [{ min_qty: 10, items: [{ item: 101, price: 4000 }, { item: 102, price: 2000 }] }],
        });
        assert.equal(r.tiers, 2);
        assert.deepEqual(item._captured.tiers.map((t) => t.min_qty).sort((a, b) => a - b), [0, 10]);
    });

    it('combo: có bậc thang nhưng THIẾU giá cơ bản → reject', async () => {
        const item = make({ product: { id: 5, is_combo: true }, components: COMBO2 });
        await assert.rejects(() => item.write_tiers({
            sale_price_item: 3,
            tiers: [{ min_qty: 10, items: [{ item: 101, price: 4000 }, { item: 102, price: 2000 }] }],
        }), /giá cơ bản/);
    });

    it('combo: bậc thang min_qty <= 0 → reject (0 dành cho giá cơ bản)', async () => {
        const item = make({ product: { id: 5, is_combo: true }, components: COMBO2 });
        await assert.rejects(() => item.write_tiers({
            sale_price_item: 3,
            base_items: [{ item: 101, price: 5000 }, { item: 102, price: 2500 }],
            tiers: [{ min_qty: 0, items: [{ item: 101, price: 5000 }, { item: 102, price: 2500 }] }],
        }), /số lượng > 0/);
    });

    it('combo: reject nếu thiếu giá 1 thành phần (giá cơ bản)', async () => {
        const item = make({
            product: { id: 5, is_combo: true },
            components: [{ item: 101, qty_unit: 2, quantity: 2 }, { item: 102, qty_unit: 1, quantity: 1 }],
        });
        await assert.rejects(() => item.write_tiers({ sale_price_item: 3, base_items: [{ item: 101, price: 5000 }] }), /Thiếu giá thành phần/);
    });
});

describe('[SalePriceItem] tenant isolation — write_tiers/set_hidden chặn chủ hàng khác', () => {
    function make() {
        const models = {
            product: { async findById() { return { id: 5, is_combo: false }; } },
            'product.combo': { async search() { return []; } },
            'sale.price.tier': { async remove() {}, async write(a) { return Object.assign({ id: 1 }, a); } },
            'sale.price.tier.item': { async write(a) { return a; } },
            // Bảng giá thuộc chủ hàng 77; user chỉ được chủ hàng 88 → phải bị chặn.
            'sale.price.storer': { async search() { return [{ id: 1, storer: 77, sale_price: 2 }]; } },
            'wh.storer.user': { async search() { return [{ storer: 88 }]; } },
        };
        const item = new SalePriceItem(makeDb(models));
        item.context = { user: { id: 1, username: 'tester', party_id: 99 } };
        item.findById = async () => ({ id: 3, product: 5, sale_price: 2 });
        item._user_can = () => false; // KHÔNG có quyền ALL_STORER
        item.pool = { connect: async () => ({ query: async () => {}, emit() {}, release() {} }) };
        return item;
    }

    it('write_tiers: user chủ hàng B không sửa bậc bảng giá chủ hàng A', async () => {
        const item = make();
        await assert.rejects(() => item.write_tiers({ sale_price_item: 3, tiers: [{ min_qty: 2, price: 9000 }] }), /không được quyền/i);
    });

    it('set_hidden: user chủ hàng B không ẩn SP bảng giá chủ hàng A', async () => {
        const item = make();
        await assert.rejects(() => item.set_hidden({ ids: [3], hidden: true }), /không được quyền/i);
    });
});

describe('[SalePrice] products member_visible lọc SP ẩn (chỉ app thành viên)', () => {
    function make(captured) {
        const models = {
            'sale.price.item': { async search() { return []; } },
            'sale.price.tier': { async search() { return []; } },
            'sale.price.tier.item': { async search() { return []; } },
        };
        const db = makeDb(models);
        db.pool = {
            query: async (q) => { captured.sql = q.text; return { rows: [] }; },
        };
        const sp = new SalePrice(db);
        sp.pool = db.pool;
        sp.findById = async () => ({ id: 1, opt_exclusive: 1, vat_included: false, vat_default: 0 });
        sp._tiers_by_item = async () => ({});
        return sp;
    }

    it('member_visible=true → SQL có điều kiện lọc hidden', async () => {
        const captured = {};
        const sp = make(captured);
        await sp.products([], { sale_price: 1, owner: 5, check_availability: false, member_visible: true });
        assert.match(captured.sql, /COALESCE\(p\.hidden, false\) = false/);
    });

    it('mặc định (staff) → KHÔNG lọc hidden', async () => {
        const captured = {};
        const sp = make(captured);
        await sp.products([], { sale_price: 1, owner: 5, check_availability: false });
        assert.doesNotMatch(captured.sql, /COALESCE\(p\.hidden, false\) = false/);
    });
});
