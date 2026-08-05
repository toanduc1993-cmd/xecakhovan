const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const BtdCollectionProduct = require('../models/btd.collection.product');
const seedCollection = require('../seed-collection');

/**
 * View chỉ được dựng bằng 1 câu DDL trong init() → bắt lại SQL là kiểm được nghiệp vụ phân bổ
 * (trọng số w, phân loại nhóm, nhánh trả hàng) mà không cần DB.
 */
function buildSql() {
    const model = Object.create(BtdCollectionProduct.prototype);
    model.tableName = 'vw_bt_collection_product';
    let captured = null;
    model.pool = { query: (text) => { captured = text; return Promise.resolve(); } };
    return model.init().then(() => captured);
}

/**
 * Chạy seed thật với model giả để bắt payload — kiểm được các bất biến mà regex trên source
 * không kiểm nổi (mọi cột không phải hàm tổng phải nằm trong groupby, mọi report cùng model...).
 */
async function runSeed() {
    const out = { basics: [], dashboards: [], visuals: [] };
    let seq = 0;
    const recorder = (bucket) => ({
        search: async () => [],
        write: async (data) => {
            const parsed = Object.assign({}, data);
            for (const k of ['fields', 'joins', 'domains', 'read_options', 'meta', 'options']) {
                if (typeof parsed[k] === 'string') parsed[k] = JSON.parse(parsed[k]);
            }
            bucket.push(parsed);
            return { id: ++seq };
        },
    });
    const db = {
        getModel: (name) => {
            if (name === 'rp.basic') return recorder(out.basics);
            if (name === 'rp.dashboard') return recorder(out.dashboards);
            if (name === 'rp.visual') return recorder(out.visuals);
            throw new Error('model không mong đợi: ' + name);
        },
    };
    await seedCollection(db);
    return out;
}

describe('vw_bt_collection_product — trọng số phân bổ bảo toàn tổng', () => {
    it('should give the whole payment to the fallback row when the liability has no lines', async () => {
        const sql = await buildSql();
        // LEFT JOIN ra 1 row rỗng; w=1 để tiền thu của phiếu này không biến mất khỏi báo cáo.
        assert.ok(sql.includes('WHEN ln.line_id IS NULL THEN 1::double precision'));
        assert.ok(sql.includes('LEFT JOIN liab_line ln ON ln.liability = l.id'));
    });

    it('should split by line value share, not by liability amount', async () => {
        const sql = await buildSql();
        // Chia theo line_total mới đảm bảo SUM(collected_amount) = tiền thu thật khi tổng dòng
        // lệch với liability.amount.
        assert.ok(sql.includes('WHEN COALESCE(lw.line_total, 0) <> 0 THEN ln.line_value / lw.line_total'));
    });

    it('should split evenly instead of dividing by zero when every line has value 0', async () => {
        const sql = await buildSql();
        assert.ok(sql.includes('ELSE 1::double precision / NULLIF(lw.line_count, 0)'));
    });

    it('should scale H and N from the liability amount so their totals stay unchanged', async () => {
        const sql = await buildSql();
        assert.ok(sql.includes('CASE WHEN pcn.rn_desc = 1 THEN pcn.amount_safe * pcn.w ELSE 0 END AS amount'));
        assert.ok(sql.includes('pcn.amount_safe * pcn.w            AS amount_display'));
        assert.ok(sql.includes('GREATEST(pcn.amount_safe - pcn.cum_collected, 0) * pcn.w AS debt'));
    });
});

describe('vw_bt_collection_product — phân loại 3 cặp nhóm', () => {
    it('should coalesce group flags to false so the fallback row still lands in a group', async () => {
        const sql = await buildSql();
        // NULL flag -> `NOT NULL` = NULL -> tiền rơi ra ngoài cả 3 nhóm và phá phép đối soát.
        for (const flag of ['is_combo', 'is_oem', 'is_khac', 'is_bac_thang']) {
            assert.ok(sql.includes(`COALESCE(ln.${flag}, false)`), `PCN thiếu COALESCE cho ${flag}`);
            assert.ok(sql.includes(`COALESCE(rl.${flag}, false)`), `trả hàng thiếu COALESCE cho ${flag}`);
        }
    });

    it('should keep is_kpi tri-state so pair 3 stays exhaustive', async () => {
        const sql = await buildSql();
        assert.ok(!sql.includes('COALESCE(ln.is_kpi'), 'is_kpi NULL = chưa phân loại, không được ép false');
        assert.ok(sql.includes('CASE WHEN pcn.is_kpi IS NULL  THEN pcn.detail_amount * pcn.w ELSE 0 END AS thu_c3_chua_phan_loai'));
    });

    it('should let combo win over bac thang in pair 1', async () => {
        const sql = await buildSql();
        assert.ok(sql.includes('CASE WHEN pcn.is_bac_thang AND NOT pcn.is_combo THEN pcn.detail_amount * pcn.w ELSE 0 END AS thu_c1_bac_thang'));
        assert.ok(sql.includes('CASE WHEN NOT pcn.is_combo AND NOT pcn.is_bac_thang THEN pcn.detail_amount * pcn.w ELSE 0 END AS thu_c1_chua_phan_loai'));
    });

    it('should NOT apply a hidden precedence between G20 and Phan phoi', async () => {
        const sql = await buildSql();
        // Loại trừ chặn ở khâu cấu hình -> lệch phải LỘ RA, không che bằng ưu tiên ngầm.
        assert.ok(!sql.includes('is_khac AND NOT pcn.is_oem'));
        assert.ok(!sql.includes('is_khac AND NOT ret.is_oem'));
    });
});

describe('vw_bt_collection_product — nhánh trả hàng', () => {
    it('should keep H and N untouched by refunds', async () => {
        const sql = await buildSql();
        const branch = sql.slice(sql.indexOf('UNION ALL'));
        assert.ok(branch.includes('0::double precision                AS amount'));
        assert.ok(branch.includes('0::double precision                AS debt'));
    });

    it('should normalise the refund to a negative number and spread it over return lines', async () => {
        const sql = await buildSql();
        assert.ok(sql.includes('-ABS(cd.amount)  AS refund_amount'));
        assert.ok(sql.includes('ret.refund_amount * ret.w          AS collected_amount'));
        assert.ok(sql.includes('rl.quantity_return'), 'giá trị dòng trả tính theo số lượng TRẢ');
    });

    it('should identify refunds through sale_order_return, not by payment code prefix', async () => {
        const sql = await buildSql();
        assert.ok(sql.includes('JOIN sale_order_return r ON r.code = cd.reference'));
        assert.ok(sql.includes('WHERE cd.sale_liability = 0'));
        assert.ok(sql.includes('AND p.amount < 0'));
    });
});

describe('vw_bt_collection_product — ngày ghi nhận', () => {
    it('should keep the prepaid rule of the payment-level view', async () => {
        const sql = await buildSql();
        assert.ok(sql.includes("(p.code LIKE '%-TT') AS is_prepaid"));
        assert.ok(sql.includes('CASE WHEN pcn.is_prepaid THEN pcn.liability_date ELSE pcn.payment_date END AS effective_date'));
    });
});

describe('btd.collection.product — schema', () => {
    it('should expose the product and category columns the dashboard filter needs', () => {
        // Model constructor bắt lỗi getModel (model liên quan có thể chưa đăng ký) nên db giả đủ dùng.
        const model = new BtdCollectionProduct({
            pool: null,
            app: { logger: { debug() {} } },
            getModel: () => { throw new Error('chưa đăng ký'); },
        });
        for (const col of [
            'product', 'product_code', 'product_name',
            'category', 'category_level1', 'category_level2', 'category_level3',
            'product_category', 'product_category_name',
            'payment_detail_id', 'doc_type', 'return_code',
            'thu_c1_combo', 'thu_c1_bac_thang', 'thu_c1_chua_phan_loai',
            'thu_c2_g20', 'thu_c2_phan_phoi', 'thu_c2_chua_phan_loai',
            'thu_c3_kpi', 'thu_c3_khong_kpi', 'thu_c3_chua_phan_loai',
        ]) {
            assert.ok(model.fields[col], `schema thiếu ${col}`);
        }
        // Hai cây danh mục khác nhau, không được trỏ nhầm về cùng một model.
        assert.equal(model.fields.category.relationship.model, 'bt.category');
        assert.equal(model.fields.product_category.relationship.model, 'product.category');
    });

    it('should read the product category from the product master, not from the BTNET mapping', async () => {
        const sql = await buildSql();
        assert.ok(sql.includes('p_self.category_id                     AS product_category'),
            'nhánh PCN phải lấy danh mục từ hồ sơ sản phẩm');
        assert.ok(sql.includes('pr.category_id                   AS product_category'),
            'nhánh trả hàng phải lấy danh mục từ hồ sơ sản phẩm');
        assert.ok(sql.includes('LEFT JOIN product_category pcat ON pcat.id = pcn.product_category'));
        assert.ok(sql.includes('LEFT JOIN product_category rpcat ON rpcat.id = ret.product_category'));
    });
});

/**
 * Model giả lập với pool ghi lại truy vấn: câu trải cây trả về `treeIds`, mọi câu khác trả rỗng.
 * Đủ để kiểm phần viết lại domain mà không cần DB.
 */
function makeModel(treeIds) {
    const model = new BtdCollectionProduct({
        pool: null,
        app: { logger: { debug() {} } },
        getModel: () => { throw new Error('chưa đăng ký'); },
    });
    const queries = [];
    model.pool = {
        query: async (sql) => {
            queries.push(sql);
            if (String(sql.text).includes('cat_tree')) {
                return { rows: (treeIds || []).map(id => ({ id })) };
            }
            return { rows: [] };
        },
    };
    return { model, queries };
}

describe('btd.collection.product — lọc danh mục sản phẩm theo cả cây con', () => {
    it('should expand a parent category into its whole subtree when filtering by equality', async () => {
        const { model, queries } = makeModel([10, 11, 12]);
        const out = await model._expand_category_domains([['product_category', '=', 10]]);
        assert.deepEqual(out, [['product_category', 'IN', [10, 11, 12]]]);
        // Trải cây theo parent_id (nguồn sự thật), không đọc bảng đóng product_category_tree.
        assert.ok(queries[0].text.includes('WITH RECURSIVE cat_tree'));
        assert.ok(queries[0].text.includes('JOIN cat_tree t ON c.parent_id = t.id'));
        assert.ok(!queries[0].text.includes('product_category_tree'));
        assert.deepEqual(queries[0].values, [[10]]);
    });

    it('should expand every id of an IN filter', async () => {
        const { model, queries } = makeModel([10, 11, 20]);
        const out = await model._expand_category_domains([['product_category', 'IN', [10, 20]]]);
        assert.deepEqual(out, [['product_category', 'IN', [10, 11, 20]]]);
        assert.deepEqual(queries[0].values, [[10, 20]]);
    });

    it('should expand the filter no matter the table prefix the engine adds', async () => {
        const { model } = makeModel([7, 8]);
        const out = await model._expand_category_domains([['vw_bt_collection_product.product_category', '=', '7']]);
        assert.deepEqual(out, [['vw_bt_collection_product.product_category', 'IN', [7, 8]]]);
    });

    it('should leave other filters and logic operators untouched', async () => {
        const { model, queries } = makeModel([1]);
        const domains = ['|', ['owner', '=', 3], ['product_category_name', 'ILIKE', 'file']];
        assert.deepEqual(await model._expand_category_domains(domains), domains);
        assert.equal(queries.length, 0, 'không có lọc danh mục thì không được đi thêm truy vấn nào');
    });

    it('should keep a non-id category value as-is instead of silently dropping the filter', async () => {
        const { model, queries } = makeModel([1]);
        // 'NULL' là cách engine domain diễn đạt "chưa phân loại" -> giữ nguyên cho engine xử lý.
        const domains = [['product_category', '=', 'NULL']];
        assert.deepEqual(await model._expand_category_domains(domains), domains);
        assert.equal(queries.length, 0);
    });

    it('should apply the subtree filter on the count/summary path too, not only on the row list', async () => {
        // count() và first() gọi thẳng _search -> chặn ở đó mới khớp số tổng với số dòng.
        const { model, queries } = makeModel([10, 11]);
        await model.count([['product_category', '=', 10]], {});
        const search = queries.find(q => String(q.text).startsWith('SELECT'));
        assert.ok(search, 'phải chạy được câu đếm');
        assert.ok(search.text.includes('= ANY('), 'domain phải thành IN sau khi trải cây');
        assert.ok(search.values.some(v => Array.isArray(v) && v.join() === '10,11'),
            'câu đếm phải nhận đủ id cây con');
    });
});


describe('Báo cáo đối soát KPI BTNet — seed 4 report trên view sản phẩm', () => {
    it('should point every report at the product-level model', async () => {
        const { basics } = await runSeed();
        assert.equal(basics.length, 4, 'phải có KPI + phân bổ nhóm + chi tiết phiếu + chi tiết sản phẩm');
        for (const b of basics) {
            // Filter dashboard là global: report nào không có cột category sẽ lỗi SQL khi lọc.
            assert.equal(b.model, 'btd.collection.product', `${b.name} phải dùng view mức sản phẩm`);
        }
    });

    it('should list every non-aggregated column of a grouped report in its groupby', async () => {
        const { basics } = await runSeed();
        for (const b of basics) {
            const groupby = b.groupby.split(',').map(s => s.trim()).filter(Boolean);
            if (groupby.length === 0) continue;
            const plain = b.fields.filter(f => !f.func && f.computed !== true).map(f => f.as);
            for (const col of plain) {
                assert.ok(groupby.includes(col),
                    `${b.name}: cột "${col}" không có hàm tổng nên phải nằm trong groupby`);
            }
        }
    });

    it('should aggregate every money column of a grouped report', async () => {
        const { basics } = await runSeed();
        const money = ['amount', 'collected_amount', 'debt', 'thu_c1_combo', 'thu_c3_kpi'];
        for (const b of basics) {
            if (!b.groupby.trim()) continue;
            for (const col of money) {
                const f = b.fields.find(x => x.as === col);
                if (f) assert.equal(f.func, 'sum', `${b.name}: ${col} phải SUM khi đã gom nhóm`);
            }
        }
    });

    it('should keep the payment-level table grouped by the payment line', async () => {
        const { basics } = await runSeed();
        const detail = basics.find(b => b.name === 'BTNET-COLLECTION - Chi tiết phiếu');
        assert.ok(detail.groupby.split(',').map(s => s.trim()).includes('payment_detail_id'),
            'gom theo line thu để bảng giữ đúng hình dạng 1 dòng / lần thu');
    });

    it('should group the product table by payment line AND product so it stays traceable', async () => {
        const { basics } = await runSeed();
        const product = basics.find(b => b.name === 'BTNET-COLLECTION - Chi tiết sản phẩm');
        assert.ok(product, 'thiếu report chi tiết theo sản phẩm');
        const groupby = product.groupby.split(',').map(s => s.trim());
        for (const col of ['payment_detail_id', 'product_code', 'product_name',
            'category_level1', 'category_level2', 'category_level3']) {
            assert.ok(groupby.includes(col), `groupby thiếu ${col}`);
        }
        // quantity lặp trên mỗi lần thu của cùng phiếu -> SUM sẽ đếm trùng.
        assert.ok(!product.fields.find(f => f.as === 'quantity'), 'không được cộng số lượng ở bảng này');
    });

    it('should carry the same document columns as the payment-level table', async () => {
        const { basics } = await runSeed();
        const detail = basics.find(b => b.name === 'BTNET-COLLECTION - Chi tiết phiếu');
        const product = basics.find(b => b.name === 'BTNET-COLLECTION - Chi tiết sản phẩm');
        const docCols = detail.fields.filter(f => !f.func && f.computed !== true).map(f => f.as);
        const productCols = product.fields.map(f => f.as);
        for (const col of docCols) {
            assert.ok(productCols.includes(col), `bảng theo sản phẩm thiếu cột chứng từ "${col}"`);
        }
    });

    it('should filter "Danh mục sản phẩm" through the product master category', async () => {
        const { dashboards } = await runSeed();
        const f = dashboards[0].options.filters.find(x => x.label === 'Danh mục sản phẩm');
        assert.ok(f, 'thiếu lọc theo danh mục sản phẩm');
        // bt.category chỉ phủ các sản phẩm đã cấu hình tay -> người dùng gõ tên danh mục quen
        // thuộc sẽ không ra kết quả. Cây danh mục trên hồ sơ sản phẩm mới là cây họ tra.
        assert.equal(f.field, 'product_category');
        assert.equal(f.relationship.model, 'product.category');
    });

    it('should still offer the BTNET category and level-1 text filters', async () => {
        const { dashboards } = await runSeed();
        const filters = dashboards[0].options.filters;
        const byCat = filters.find(f => f.field === 'category');
        const byLv1 = filters.find(f => f.field === 'category_level1');
        assert.ok(byCat, 'thiếu lọc theo danh mục BTNET');
        assert.equal(byCat.relationship.model, 'bt.category');
        assert.ok(byLv1, 'thiếu lọc theo ngành hàng');
        // searchBox gọi f.datatype.toLowerCase() cho field không có relationship -> thiếu là ném lỗi.
        assert.ok(byLv1.datatype, 'filter text bắt buộc khai datatype');
    });

    it('should add the product table as a visual bound to the product report', async () => {
        const { basics, visuals } = await runSeed();
        const productBasicIndex = basics.findIndex(b => b.name === 'BTNET-COLLECTION - Chi tiết sản phẩm');
        const visual = visuals.find(v => v.name === 'Chi tiết tiền thu theo sản phẩm');
        assert.ok(visual, 'thiếu visual bảng theo sản phẩm');
        assert.equal(visual.type, 'chart-table');
        // rp.basic được write trước rp.dashboard/rp.visual nên id = thứ tự write, bắt đầu từ 1.
        assert.equal(visual.options.data[0].report, productBasicIndex + 1);
        const keys = visual.options.columns.map(c => c.key);
        for (const k of ['payment_code', 'inventory_code', 'order_code', 'return_code', 'customer_code',
            'effective_date', 'sale_name', 'product_code', 'product_name', 'product_category_name',
            'category_level1', 'collected_amount']) {
            assert.ok(keys.includes(k), `bảng theo sản phẩm thiếu cột ${k}`);
        }
    });
});

describe('Báo cáo đối soát KPI BTNet — script bảng theo sản phẩm', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const src = fs.readFileSync(path.join(__dirname, '..', 'seed-collection.js'), 'utf8');
    const script = src.match(/const PRODUCT_SCRIPT = `([\s\S]*?)`\.trim\(\)/)[1];

    function run(rows) {
        new Function('rows', script)(rows);
        return rows;
    }

    it('should number the rows and label the two empty cases', () => {
        const rows = run([
            { product_code: 'SP1', category_level1: 'Giặt xả' },
            { product_code: null, category_level1: null },
        ]);
        assert.deepEqual(rows.map(r => r.stt), [1, 2]);
        assert.equal(rows[1].product_code, '(không có dòng hàng)');
        assert.equal(rows[1].category_level1, '(chưa phân loại)');
        assert.equal(rows[0].product_code, 'SP1', 'không được ghi đè giá trị có thật');
    });
});
