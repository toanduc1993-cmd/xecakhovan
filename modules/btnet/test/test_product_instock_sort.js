const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const BtnetProduct = require('../models/bt.product');

const logger = { info() {}, debug() {}, warn() {}, error() {} };

/**
 * 30 SP: theo thứ tự MẶC ĐỊNH các SP tồn cao (P21, P25, P29) nằm CUỐI danh sách —
 * code cũ tính tồn SAU phân trang nên trang 1 (20 SP đầu) toàn tồn 0, chúng không bao giờ nổi lên.
 */
const ALL = [];
for (let i = 1; i <= 30; i++) ALL.push({ id: i, name: 'SP ' + String(i).padStart(2, '0'), code: 'P' + i, list_price: 1000, uom_rate: 1 });
const STOCK = { 21: '2100', 25: '1641', 29: '682', 5: '540', 12: '540' }; // SUM trả CHUỖI như count_instock

function makeProduct(fx) {
    fx = fx || {};
    const captured = { productCalls: [], poolQueries: [] };
    const models = {
        product: {
            search: async (domains, opts) => {
                captured.productCalls.push({ domains, opts });
                const idIn = (domains || []).find((d) => Array.isArray(d) && String(d[0]).includes('id') && d[1] === 'IN');
                let rows = ALL.map((p) => ({ ...p }));
                if (idIn) rows = rows.filter((p) => idIn[2].includes(p.id));
                else if (opts && opts.limit && opts.limit < 1000) rows = rows.slice(opts.offset || 0, (opts.offset || 0) + opts.limit);
                return rows;
            },
            get_base_unit: async () => ({ id: 1, name: 'Cái', rate: 1, factor: 1, precision: 0 }),
        },
        'wh.inventory': {},
        'wh.storer.user': { has_access: async () => fx.hasAccess !== false },
        'wh.warehouse.user': { mine: async () => [{ id: 9 }] },
    };
    const db = {
        pool: {
            query: async (q) => {
                captured.poolQueries.push(q);
                const ids = q.values[0];
                return { rows: Object.keys(STOCK).map(Number).filter((id) => ids.includes(id)).map((id) => ({ product: id, quantity: STOCK[id] })) };
            },
        },
        app: { logger, getContext: () => ({}) },
        getModel: (n) => { if (!models[n]) throw new Error('no ' + n); const mm = models[n]; if (!mm.columns) mm.columns = []; if (!mm.tableName) mm.tableName = n.replace(/\./g, '_'); return mm; },
    };
    const m = new BtnetProduct(db);
    m.context = { user: { id: 37 } };
    m._captured = captured;
    return m;
}

describe('Tồn kho · sort=instock_desc trên TOÀN TẬP trước phân trang (BE-1/BE-2)', () => {
    it('🔺 SP tồn cao nằm CUỐI thứ tự mặc định → trang 1 vẫn PHẢI chứa chúng, giảm dần', async () => {
        const m = makeProduct();
        const page1 = await m.search([['owner', '=', 3]], { get_instock: true, sort: 'instock_desc', limit: 20, offset: 0 });
        assert.equal(page1.length, 20);
        assert.equal(page1[0].id, 21); // 2100
        assert.equal(page1[1].id, 25); // 1641
        assert.equal(page1[2].id, 29); // 682
        assert.equal(Number(page1[0].instock), 2100);
        // Tồn bằng nhau (540) → thứ cấp theo TÊN ổn định: SP 05 trước SP 12
        assert.equal(page1[3].id, 5);
        assert.equal(page1[4].id, 12);
    });
    it('số tồn giữ NGUYÊN dạng giá trị như count_instock (chuỗi SUM, thiếu → 0)', async () => {
        const m = makeProduct();
        const page1 = await m.search([['owner', '=', 3]], { get_instock: true, sort: 'instock_desc', limit: 20, offset: 0 });
        assert.equal(page1[0].instock, '2100'); // raw SUM — không đổi công thức/kiểu
        assert.equal(page1[10].instock, 0);
    });
    it('phân trang đúng: trang 1 + trang 2 không trùng, không sót (đủ 30)', async () => {
        const m = makeProduct();
        const p1 = await m.search([['owner', '=', 3]], { get_instock: true, sort: 'instock_desc', limit: 20, offset: 0 });
        const p2 = await m.search([['owner', '=', 3]], { get_instock: true, sort: 'instock_desc', limit: 20, offset: 20 });
        const ids = p1.concat(p2).map((p) => p.id);
        assert.equal(new Set(ids).size, 30);
        assert.equal(ids.length, 30);
    });
    it('thứ tự ổn định giữa các lần gọi', async () => {
        const m = makeProduct();
        const a = (await m.search([['owner', '=', 3]], { get_instock: true, sort: 'instock_desc', limit: 20, offset: 0 })).map((p) => p.id);
        const b = (await m.search([['owner', '=', 3]], { get_instock: true, sort: 'instock_desc', limit: 20, offset: 0 })).map((p) => p.id);
        assert.deepEqual(a, b);
    });
    it('không N+1: cả trang → đúng 1 truy vấn tồn (GROUP BY), lọc owner + kho được xem', async () => {
        const m = makeProduct();
        await m.search([['owner', '=', 3]], { get_instock: true, sort: 'instock_desc', limit: 20, offset: 0 });
        assert.equal(m._captured.poolQueries.length, 1, '1 truy vấn tồn cho cả tập');
        const q = m._captured.poolQueries[0];
        assert.match(q.text, /GROUP BY/i);
        assert.match(q.text, /qty_instock > 0/);
        assert.match(q.text, /wh_inventory_line/);
        assert.match(q.text, /wh_location/);
        assert.deepEqual(q.values[1], 3);      // owner
        assert.deepEqual(q.values[2], [9]);    // kho user được xem
    });
});

describe('Tồn kho · MẶC ĐỊNH giữ nguyên (màn tạo đơn không xáo trộn) + hết N+1', () => {
    it('không truyền sort → thứ tự = thứ tự Product.search trả (như cũ), limit/offset đẩy xuống ORM', async () => {
        const m = makeProduct();
        const rows = await m.search([['owner', '=', 3]], { get_instock: true, limit: 20, offset: 0 });
        assert.deepEqual(rows.map((p) => p.id), ALL.slice(0, 20).map((p) => p.id), 'thứ tự mặc định KHÔNG đổi');
        const call = m._captured.productCalls[0];
        assert.equal(call.opts.limit, 20); // phân trang vẫn ở ORM như cũ
        // instock vẫn được gắn nhưng bằng 1 truy vấn batch (hết N+1)
        assert.equal(m._captured.poolQueries.length, 1);
        assert.equal(rows.find((p) => p.id === 5).instock, '540');
        assert.equal(rows[0].instock, 0);
    });
    it('không có quyền chủ hàng → sort instock bị bỏ qua, chạy đường mặc định, không query tồn', async () => {
        const m = makeProduct({ hasAccess: false });
        const rows = await m.search([['owner', '=', 3]], { get_instock: true, sort: 'instock_desc', limit: 20, offset: 0 });
        assert.deepEqual(rows.map((p) => p.id), ALL.slice(0, 20).map((p) => p.id));
        assert.equal(m._captured.poolQueries.length, 0);
        assert.equal(rows[0].instock, undefined); // như cũ: không gắn instock khi không có quyền
    });
});
