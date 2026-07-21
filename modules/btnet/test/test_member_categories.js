const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const BtMemberCatalog = require('../models/bt.member.catalog');
const BtnetCategory = require('../models/bt.category');

/* BUG PROD (App Member): CAT-01 lỗi
 *   bt.member.catalog/categories → {"code":"EXECUTE_ERROR","message":"column \"name\" does not exist"}
 *
 * bt_category KHÔNG có cột `name`: danh mục là 3 cấp level1/level2/level3, tên hiển thị do JS
 * ghép SAU khi query. `orderBy: 'name ASC'` đi thẳng vào SQL nên Postgres ném lỗi.
 *
 * Lỗi thứ 2 nằm ngay sau: Category.search chỉ đặt `display_name`, còn App đọc `name` — sửa
 * mỗi orderBy thì hết lỗi 500 nhưng chip danh mục hiện RỖNG. */

const ROWS = [
    { id: 3, level1: 'Đồ uống', level2: 'Nước ngọt', level3: '', key: 'k3' },
    { id: 1, level1: 'Thực phẩm', level2: '', level3: '', key: 'k1' },
];

function makeCatalog(fx = {}) {
    const captured = {};
    // bt.category THẬT (không stub) — chính search() của nó đặt display_name.
    const category = new BtnetCategory({
        pool: {},
        app: { logger: { info() {}, debug() {}, warn() {}, error() {} } },
        getModel: () => { throw new Error('không cần model khác'); },
    });
    category._search = async (domains, opts) => {
        captured.domains = domains;
        captured.opts = opts;
        return (fx.rows || ROWS).map((r) => ({ ...r }));
    };

    const db = {
        pool: {},
        app: { logger: { info() {}, debug() {}, warn() {}, error() {} } },
        getModel: (n) => {
            if (n === 'bt.category') return category;
            throw new Error('test mock thiếu model ' + n);
        },
    };
    const m = new BtMemberCatalog(db);
    m.context = { user: { id: 10, username: 'member10' } };
    m._captured = captured;
    return m;
}

describe('bt.member.catalog.categories — CAT-01', () => {
    it('🔺 BUG GỐC: KHÔNG sắp theo cột "name" (cột không tồn tại → lỗi SQL)', async () => {
        const m = makeCatalog();
        await m.categories();
        const orderBy = m._captured.opts.orderBy;
        const cols = Array.isArray(orderBy) ? orderBy : String(orderBy).split(' ');
        assert.ok(!cols.includes('name'), `orderBy vẫn dính cột "name": ${JSON.stringify(orderBy)}`);
    });

    it('sắp theo đúng 3 cấp level1 → level2 → level3', async () => {
        const m = makeCatalog();
        await m.categories();
        assert.deepEqual(m._captured.opts.orderBy, ['level1', 'ASC', 'level2', 'ASC', 'level3', 'ASC']);
    });

    it('🔺 mỗi danh mục PHẢI có `name` cho App (search chỉ đặt display_name → chip rỗng)', async () => {
        const m = makeCatalog();
        const rows = await m.categories();
        assert.equal(rows.length, 2);
        for (const r of rows) {
            assert.ok(r.name && r.name.length > 0, `danh mục #${r.id} thiếu name`);
            assert.ok(r.id > 0);
        }
    });

    it('tên ghép theo cấp, bỏ cấp rỗng — "Đồ uống > Nước ngọt", không có " > " thừa', async () => {
        const m = makeCatalog();
        const rows = await m.categories();
        const byId = Object.fromEntries(rows.map((r) => [r.id, r.name]));
        assert.equal(byId[3], 'Đồ uống > Nước ngọt');
        assert.equal(byId[1], 'Thực phẩm');
    });

    it('không có danh mục nào → trả mảng rỗng, không ném lỗi', async () => {
        const m = makeCatalog({ rows: [] });
        assert.deepEqual(await m.categories(), []);
    });
});
