const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const BtdCollectionDetail = require('../models/btd.collection.detail');

/**
 * View chỉ được dựng bằng 1 câu DDL trong init() → bắt lại SQL là kiểm được nghiệp vụ
 * (ngày ghi nhận, nhánh trả hàng, 9 cột 3 cặp) mà không cần DB.
 */
function buildSql() {
    const model = Object.create(BtdCollectionDetail.prototype);
    model.tableName = 'vw_bt_collection_detail';
    let captured = null;
    model.pool = { query: (text) => { captured = text; return Promise.resolve(); } };
    return model.init().then(() => captured);
}

function fieldNames() {
    const model = Object.create(BtdCollectionDetail.prototype);
    const captured = {};
    // Bắt schema truyền vào super() mà không chạy constructor của Model.
    const fake = Object.getPrototypeOf(BtdCollectionDetail.prototype);
    return { model, captured, fake };
}

describe('vw_bt_collection_detail — ngày ghi nhận tiền thu', () => {
    it('should record a normal payment on the payment document date', async () => {
        const sql = await buildSql();
        assert.ok(sql.includes('ELSE pd.payment_date END AS effective_date'),
            'PTT thường phải ghi nhận theo ngày chứng từ phiếu thu');
    });

    it('should record a prepaid payment on the liability document date', async () => {
        const sql = await buildSql();
        assert.ok(sql.includes('CASE WHEN pd.is_prepaid THEN l.effective_date'),
            'PTT trả trước phải ghi nhận theo ngày chứng từ phiếu công nợ');
        assert.ok(sql.includes("(p.code LIKE '%-TT') AS is_prepaid"),
            'nhận diện trả trước theo hậu tố mã -TT do pay_order sinh ra');
    });

    it('should exclude prepaid amounts not yet applied to any liability', async () => {
        const sql = await buildSql();
        // sale_liability = 0 -> phần trả trước chưa gán PCN, không được vào báo cáo.
        assert.ok(sql.includes('WHERE cd.sale_liability > 0'));
    });
});

describe('vw_bt_collection_detail — phiếu thanh toán trả hàng', () => {
    it('should join return payments through sale_order_return, not by payment code prefix', async () => {
        const sql = await buildSql();
        assert.ok(sql.includes('JOIN sale_order_return r ON r.code = cd.reference'),
            'nhận diện theo cấu trúc để không nhặt cả WITHDRAW / hoàn tiền theo đơn');
        assert.ok(sql.includes('AND p.amount < 0'));
        assert.ok(sql.includes('WHERE cd.sale_liability = 0'),
            'chỉ line KHÔNG gán PCN mới là thanh toán trả hàng');
    });

    it('should normalise refund collected_amount to a negative number', async () => {
        const sql = await buildSql();
        assert.ok(sql.includes('-ABS(cd.amount)  AS refund_amount'),
            'dấu detail trong dữ liệu cũ không nhất quán -> chuẩn hoá về âm');
        assert.ok(sql.includes('rp.refund_amount                   AS collected_amount'));
    });

    it('should classify refunds from the return lines products', async () => {
        const sql = await buildSql();
        assert.ok(sql.includes('FROM sale_order_return_line rl'));
        assert.ok(sql.includes('LEFT JOIN bt_product_category rm ON rm.id = rl.product'));
        assert.ok(sql.includes('rl.quantity_return'), 'giá trị dòng trả tính theo số lượng TRẢ');
    });

    it('should keep H (phiếu xuất) and N (công nợ) untouched by refunds', async () => {
        const sql = await buildSql();
        const returnBranch = sql.slice(sql.indexOf('UNION ALL'));
        assert.ok(returnBranch.includes('0::double precision                AS amount'),
            'trả hàng không phải phiếu xuất -> không cộng vào H');
        assert.ok(returnBranch.includes('0::double precision                AS debt'));
    });

    it('should leave every legacy KPI group at 0 on refund rows', async () => {
        const sql = await buildSql();
        const returnBranch = sql.slice(sql.indexOf('UNION ALL'));
        for (const legacy of [
            'dt_combo', 'dt_bac_thang', 'dt_oem', 'dt_khac', 'dt_chua_phan_loai',
            'thu_combo', 'thu_bac_thang', 'thu_oem', 'thu_khac', 'thu_chua_phan_loai',
        ]) {
            assert.ok(returnBranch.includes(`0::double precision AS ${legacy}`),
                `${legacy} phải = 0 trên dòng trả hàng (modules/kpi đang đọc cột này)`);
        }
    });
});

describe('vw_bt_collection_detail — 3 cặp nhóm đối soát', () => {
    it('should expose exactly the 9 columns of the 3 pairs', async () => {
        const sql = await buildSql();
        const expected = [
            'thu_c1_combo', 'thu_c1_bac_thang', 'thu_c1_chua_phan_loai',
            'thu_c2_g20', 'thu_c2_phan_phoi', 'thu_c2_chua_phan_loai',
            'thu_c3_kpi', 'thu_c3_khong_kpi', 'thu_c3_chua_phan_loai',
        ];
        for (const col of expected) {
            assert.ok(sql.includes(`AS ${col}`), `thiếu cột ${col}`);
        }
    });

    it('should make pair 1 exhaustive — combo wins over bac thang', async () => {
        const sql = await buildSql();
        assert.ok(sql.includes('SUM(CASE WHEN is_bac_thang AND NOT is_combo THEN line_value ELSE 0 END)   AS c1_bac_thang'));
        assert.ok(sql.includes('SUM(CASE WHEN NOT is_combo AND NOT is_bac_thang THEN line_value ELSE 0 END) AS c1_chua_phan_loai'));
    });

    it('should NOT apply a hidden precedence between G20 and Phan phoi', async () => {
        const sql = await buildSql();
        // Loại trừ được chặn ở khâu cấu hình -> báo cáo giữ nguyên số để lệch lộ ra.
        assert.ok(sql.includes('SUM(CASE WHEN is_oem  THEN line_value ELSE 0 END)                         AS c2_g20'));
        assert.ok(sql.includes('SUM(CASE WHEN is_khac THEN line_value ELSE 0 END)                         AS c2_phan_phoi'));
        assert.ok(!sql.includes('is_khac AND NOT is_oem'), 'không được áp ưu tiên ngầm cho cặp 2');
    });

    it('should treat is_kpi as tri-state so pair 3 is exhaustive', async () => {
        const sql = await buildSql();
        assert.ok(sql.includes('SUM(CASE WHEN is_kpi IS TRUE  THEN line_value ELSE 0 END)                 AS c3_kpi'));
        assert.ok(sql.includes('SUM(CASE WHEN is_kpi IS FALSE THEN line_value ELSE 0 END)                 AS c3_khong_kpi'));
        assert.ok(sql.includes('SUM(CASE WHEN is_kpi IS NULL  THEN line_value ELSE 0 END)                 AS c3_chua_phan_loai'));
    });

    it('should declare all 9 pair columns on the model schema', () => {
        const src = fs.readFileSync(path.join(__dirname, '..', 'models', 'btd.collection.detail.js'), 'utf8');
        for (const col of [
            'thu_c1_combo', 'thu_c1_bac_thang', 'thu_c1_chua_phan_loai',
            'thu_c2_g20', 'thu_c2_phan_phoi', 'thu_c2_chua_phan_loai',
            'thu_c3_kpi', 'thu_c3_khong_kpi', 'thu_c3_chua_phan_loai',
            'doc_type', 'return_code',
        ]) {
            assert.match(src, new RegExp(`${col}:\\s*{`), `schema thiếu ${col}`);
        }
    });
});

describe('Báo cáo đối soát KPI BTNet — pivot bảng đối soát', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'seed-collection.js'), 'utf8');
    const script = src.match(/const BREAKDOWN_SCRIPT = `([\s\S]*?)`\.trim\(\)/)[1];

    function runPivot(row) {
        const rows = [row];
        new Function('rows', script)(rows);
        return rows;
    }

    it('should pivot into 3 pairs of 3 groups plus a pair total each', () => {
        const rows = runPivot({
            thu_c1_combo: 10, thu_c1_bac_thang: 20, thu_c1_chua_phan_loai: 70,
            thu_c2_g20: 30, thu_c2_phan_phoi: 40, thu_c2_chua_phan_loai: 30,
            thu_c3_kpi: 50, thu_c3_khong_kpi: 25, thu_c3_chua_phan_loai: 25,
        });
        assert.equal(rows.length, 12);
        const totals = rows.filter(r => r.is_total);
        assert.equal(totals.length, 3);
        // Đây là phép đối soát: tổng 3 cặp phải bằng nhau.
        assert.deepEqual(totals.map(t => t.by_cash), [100, 100, 100]);
    });

    it('should surface a mismatch instead of hiding it when a product sits in both G20 and Phan phoi', () => {
        // SP bật cả 2 cờ -> cặp 2 đếm 2 lần -> tổng cặp 2 cao hơn. Phải LỘ RA.
        const rows = runPivot({
            thu_c1_combo: 0, thu_c1_bac_thang: 0, thu_c1_chua_phan_loai: 100,
            thu_c2_g20: 100, thu_c2_phan_phoi: 100, thu_c2_chua_phan_loai: 0,
            thu_c3_kpi: 0, thu_c3_khong_kpi: 0, thu_c3_chua_phan_loai: 100,
        });
        const totals = rows.filter(r => r.is_total).map(t => t.by_cash);
        assert.deepEqual(totals, [100, 200, 100]);
    });

    it('should keep refunds negative through the pivot', () => {
        const rows = runPivot({
            thu_c1_combo: -500, thu_c1_bac_thang: 0, thu_c1_chua_phan_loai: 0,
            thu_c2_g20: 0, thu_c2_phan_phoi: 0, thu_c2_chua_phan_loai: -500,
            thu_c3_kpi: 0, thu_c3_khong_kpi: 0, thu_c3_chua_phan_loai: -500,
        });
        const totals = rows.filter(r => r.is_total).map(t => t.by_cash);
        assert.deepEqual(totals, [-500, -500, -500]);
    });

    it('should identify the dashboard by options.code so the rename does not duplicate it', () => {
        assert.match(src, /const dashboardName = 'Báo cáo đối soát KPI BTNet'/);
        assert.match(src, /d\.options && d\.options\.code === code/);
        // Nếu tra theo name trước thì lần seed sau khi đổi tên sẽ tạo dashboard thứ 2.
        const fn = src.slice(src.indexOf('async function upsertDashboard'));
        const byCode = fn.indexOf('d.options.code === code');
        const byName = fn.indexOf("Dashboard.search([['name'");
        assert.ok(byCode > -1 && byCode < byName, 'phải tra theo options.code TRƯỚC name');
    });
});
