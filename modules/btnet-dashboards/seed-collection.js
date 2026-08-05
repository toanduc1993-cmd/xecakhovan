/**
 * Idempotent seed của rp_basic / rp_dashboard / rp_visual cho dashboard
 * "Báo cáo đối soát KPI BTNet" (tên cũ: "Báo cáo thu tiền").
 *
 * Data source: btd.collection.product (view vw_bt_collection_product) — 1 row / (line thu ×
 * dòng hàng), gồm cả line thanh toán TRẢ HÀNG (doc_type='TRA_HANG', tiền thu ÂM).
 *
 * ── VÌ SAO DÙNG VIEW MỨC SẢN PHẨM CHO CẢ 4 REPORT ───────────────────────────
 * Bộ lọc của rp.dashboard là GLOBAL: domain được ghép thẳng vào SQL của MỌI visual. Muốn lọc
 * theo danh mục sản phẩm thì mọi report trên dashboard phải có cột `category`, tức phải cùng
 * chạy trên view mức sản phẩm — report nào thiếu cột sẽ lỗi SQL ngay khi người dùng đặt lọc.
 * Hai bảng mức phiếu/mức sản phẩm gom lại bằng `groupby`, nên hình dạng bảng không đổi.
 *
 * btd.collection.detail vẫn giữ nguyên cho modules/kpi — không report nào ở đây dùng nữa.
 *
 * Bảng hiển thị dùng 9 cột tiền thu theo 3 CẶP nhóm (thu_c1_* / thu_c2_* / thu_c3_*).
 * Nhóm cũ (dt_ và thu_ theo OEM/Khác) chỉ còn trong view mức phiếu cho modules/kpi.
 *
 * Visuals:
 *   Row 1 — 4 KPI cards: Số phiếu / Tổng phiếu xuất H / Thu tiền M / Công nợ còn lại N.
 *   Row 2 — Table "Đối soát tiền thu theo 3 cặp nhóm" (9 nhóm + 3 dòng Tổng cặp).
 *   Row 3 — Table "Chi tiết tiền thu" (gom theo line thu).
 *   Row 4 — Table "Chi tiết tiền thu theo sản phẩm" (gom theo line thu × sản phẩm) — cùng bộ
 *           cột chứng từ với Row 3, tách thêm một cấp theo sản phẩm/danh mục để truy vết.
 * chart-table tải toàn bộ rows (fetchall) rồi phân trang + tìm kiếm ở client.
 */

const DASHBOARD_CODE = 'btnet-collection';
const GROUP_LABEL = 'BTNET - Báo cáo đối soát KPI BTNet';

const BASIC_KPI_NAME = 'BTNET-COLLECTION - KPI';
const BASIC_BREAKDOWN_NAME = 'BTNET-COLLECTION - Phân bổ nhóm';
const BASIC_DETAIL_NAME = 'BTNET-COLLECTION - Chi tiết phiếu';
const BASIC_PRODUCT_NAME = 'BTNET-COLLECTION - Chi tiết sản phẩm';

const SOURCE_MODEL = 'btd.collection.product';

function stringifyJson(obj, keys) {
    const out = Object.assign({}, obj);
    for (const k of keys) {
        if (out[k] !== undefined && out[k] !== null && typeof out[k] !== 'string') {
            out[k] = JSON.stringify(out[k]);
        }
    }
    return out;
}

/**
 * KHÔNG dùng option { write_only: true }: trong template-core (db/models/base.js) option đó
 * biến nhánh UPDATE thành no-op (chỉ cho phép INSERT) — bản ghi rp_basic cũ sẽ không bao giờ
 * được cập nhật fields/script, dashboard hiển thị định nghĩa cũ dù seed đã chạy.
 */
async function upsertBasic(Basic, matchName, payload) {
    const jsonKeys = ['fields', 'joins', 'domains', 'read_options', 'meta'];
    const data = stringifyJson(payload, jsonKeys);
    const existing = await Basic.search([['name', '=', matchName]]);
    if (existing.length > 0) {
        const id = existing[0].id;
        await Basic.write(Object.assign({ id }, data));
        return id;
    }
    const created = await Basic.write(data);
    if (created && created.id) return created.id;
    const again = await Basic.search([['name', '=', matchName]]);
    return again[0] && again[0].id;
}

/**
 * Định danh dashboard theo options.code, KHÔNG theo name — dashboard này đã đổi tên
 * ("Báo cáo thu tiền" -> "Báo cáo đối soát KPI BTNet"). Nếu tra theo name thì lần seed sau
 * khi đổi tên sẽ không tìm thấy bản cũ và tạo thêm một dashboard trùng lặp.
 * Fallback tra theo name cho trường hợp bản ghi cũ chưa có options.code.
 */
async function upsertDashboard(Dashboard, matchName, payload) {
    const data = stringifyJson(payload, ['options']);
    const code = payload.options && payload.options.code;
    let existing = [];
    if (code) {
        const all = await Dashboard.search([]);
        existing = all.filter(d => d.options && d.options.code === code);
    }
    if (existing.length === 0) {
        existing = await Dashboard.search([['name', '=', matchName]]);
    }
    if (existing.length > 0) {
        const id = existing[0].id;
        await Dashboard.write(Object.assign({ id }, data));
        return id;
    }
    const created = await Dashboard.write(data);
    if (created && created.id) return created.id;
    const again = await Dashboard.search([['name', '=', matchName]]);
    return again[0] && again[0].id;
}

async function upsertVisual(Visual, dashboardId, ordering, payload) {
    const data = stringifyJson(payload, ['options']);
    const existing = await Visual.search([
        ['dashboard', '=', dashboardId],
        ['ordering', '=', ordering],
    ]);
    if (existing.length > 0) {
        const id = existing[0].id;
        await Visual.write(Object.assign({ id }, data));
        return id;
    }
    const created = await Visual.write(data);
    return created && created.id;
}

// Pivot 1 row (9 SUM cột) thành 3 cặp × (3 nhóm + Tổng cặp) = 12 rows.
// 3 dòng "Tổng cặp" là phép ĐỐI SOÁT: phải bằng nhau. Lệch => có sản phẩm bật cả G20 lẫn
// Phân phối trong dữ liệu cũ (cấu hình mới đã bị chặn) — sửa tại khâu khai báo sản phẩm.
const BREAKDOWN_SCRIPT = `
const row = rows[0] || {};
const num = function(key){ return Number(row[key]) || 0; };
const pairs = [
    { pair_name: 'Combo / Bậc thang', groups: [
        { group_name: 'Combo',          key: 'thu_c1_combo' },
        { group_name: 'Bậc thang',      key: 'thu_c1_bac_thang' },
        { group_name: 'Chưa phân loại', key: 'thu_c1_chua_phan_loai' },
    ] },
    { pair_name: 'G20 / Phân phối', groups: [
        { group_name: 'G20',            key: 'thu_c2_g20' },
        { group_name: 'Phân phối',      key: 'thu_c2_phan_phoi' },
        { group_name: 'Chưa phân loại', key: 'thu_c2_chua_phan_loai' },
    ] },
    { pair_name: 'Tính KPI / Không tính KPI', groups: [
        { group_name: 'Tính KPI',       key: 'thu_c3_kpi' },
        { group_name: 'Không tính KPI', key: 'thu_c3_khong_kpi' },
        { group_name: 'Chưa phân loại', key: 'thu_c3_chua_phan_loai' },
    ] },
];
rows.length = 0;
for (const p of pairs) {
    let total = 0;
    for (const g of p.groups) {
        const v = num(g.key);
        total += v;
        rows.push({ pair_name: p.pair_name, group_name: g.group_name, by_cash: v, is_total: false });
    }
    rows.push({ pair_name: p.pair_name, group_name: 'Tổng cặp', by_cash: total, is_total: true });
}
`.trim();

// Thêm STT cho bảng chi tiết. chart-table gọi rp-data với fetchall=true nên script thấy TOÀN BỘ
// rows; phân trang và tìm kiếm do chart-table làm ở client.
const DETAIL_SCRIPT = `
for (let i = 0; i < rows.length; i++) {
    rows[i].stt = i + 1;
}
`.trim();

// Bảng theo sản phẩm: gán STT và đặt nhãn cho 2 nhóm row không có sản phẩm để không hiện ô trống.
// - product_code rỗng: PCN không có dòng hàng nào (xem quy tắc w=1 ở btd.collection.product).
// - category rỗng: sản phẩm chưa được khai báo trong bt_product_category.
const PRODUCT_SCRIPT = `
for (let i = 0; i < rows.length; i++) {
    rows[i].stt = i + 1;
    if (!rows[i].product_code) rows[i].product_code = '(không có dòng hàng)';
    if (!rows[i].product_category_name) rows[i].product_category_name = '(chưa phân loại)';
    if (!rows[i].category_level1) rows[i].category_level1 = '(chưa phân loại)';
}
`.trim();

module.exports = async function seedCollection(db) {
    const adminCtx = { user: { admin: true, roles: [], username: 'btnet-dashboards-seed-collection' } };
    const Basic = db.getModel('rp.basic', adminCtx);
    const Dashboard = db.getModel('rp.dashboard', adminCtx);
    const Visual = db.getModel('rp.visual', adminCtx);

    // ── rp.basic: KPI (4 metrics) ────────────────────────────────────────────
    const kpiId = await upsertBasic(Basic, BASIC_KPI_NAME, {
        name: BASIC_KPI_NAME,
        model: SOURCE_MODEL,
        orderby: '',
        groupby: '',
        timestamp: 'effective_date',
        fields: [
            { col: 'liability_id',     as: 'so_phieu',         func: 'count_distinct', label: 'Số phiếu' },
            { col: 'amount',           as: 'tong_xuat',        func: 'sum',            label: 'Tổng phiếu xuất (H)' },
            { col: 'collected_amount', as: 'thu_trong_ky',     func: 'sum',            label: 'Thu tiền trong kỳ (M)' },
            { col: 'debt',             as: 'cong_no_con_lai',  func: 'sum',            label: 'Công nợ còn lại (N)' },
        ],
        joins: [],
        domains: [],
        group_label: GROUP_LABEL,
        display_index: 1,
        read_options: {},
        roles: [],
        description: '4 KPI tổng hợp công nợ phiếu xuất theo kỳ.',
    });

    // ── rp.basic: Phân bổ nhóm (pivot 8 SUM → 4 rows + Tổng qua script) ──────
    const breakdownId = await upsertBasic(Basic, BASIC_BREAKDOWN_NAME, {
        name: BASIC_BREAKDOWN_NAME,
        model: SOURCE_MODEL,
        orderby: '',
        groupby: '',
        timestamp: 'effective_date',
        fields: [
            { col: 'thu_c1_combo',          as: 'thu_c1_combo',          func: 'sum', label: 'Thu Combo' },
            { col: 'thu_c1_bac_thang',      as: 'thu_c1_bac_thang',      func: 'sum', label: 'Thu Bậc thang' },
            { col: 'thu_c1_chua_phan_loai', as: 'thu_c1_chua_phan_loai', func: 'sum', label: 'Thu Chưa phân loại (cặp 1)' },
            { col: 'thu_c2_g20',            as: 'thu_c2_g20',            func: 'sum', label: 'Thu G20' },
            { col: 'thu_c2_phan_phoi',      as: 'thu_c2_phan_phoi',      func: 'sum', label: 'Thu Phân phối' },
            { col: 'thu_c2_chua_phan_loai', as: 'thu_c2_chua_phan_loai', func: 'sum', label: 'Thu Chưa phân loại (cặp 2)' },
            { col: 'thu_c3_kpi',            as: 'thu_c3_kpi',            func: 'sum', label: 'Thu Tính KPI' },
            { col: 'thu_c3_khong_kpi',      as: 'thu_c3_khong_kpi',      func: 'sum', label: 'Thu Không tính KPI' },
            { col: 'thu_c3_chua_phan_loai', as: 'thu_c3_chua_phan_loai', func: 'sum', label: 'Thu Chưa phân loại (cặp 3)' },
        ],
        joins: [],
        domains: [],
        group_label: GROUP_LABEL,
        display_index: 2,
        read_options: {},
        roles: [],
        script: BREAKDOWN_SCRIPT,
        description: 'Đối soát tiền thu theo 3 cặp nhóm — 9 nhóm + 3 dòng Tổng cặp phải bằng nhau.',
    });

    // ── rp.basic: Chi tiết phiếu ─────────────────────────────────────────────
    // View nguồn mịn tới mức dòng hàng nên phải GOM LẠI theo line thu để bảng giữ đúng hình dạng
    // cũ (1 dòng / line thu). Mọi cột không phải hàm tổng đều phải nằm trong groupby — Postgres
    // không suy ra được phụ thuộc hàm trên view.
    const detailId = await upsertBasic(Basic, BASIC_DETAIL_NAME, {
        name: BASIC_DETAIL_NAME,
        model: SOURCE_MODEL,
        orderby: 'effective_date, desc',
        groupby: 'payment_detail_id, doc_type, customer_code, effective_date, payment_code, return_code, order_code, inventory_code, customer_name, sale_name',
        timestamp: 'effective_date',
        fields: [
            { col: 'payment_detail_id', as: 'payment_detail_id', label: 'ID line thu' },
            { col: 'doc_type',         as: 'doc_type',         label: 'Loại CT' },
            { col: 'customer_code',    as: 'customer_code',    label: 'Mã KH' },
            { col: 'effective_date',   as: 'effective_date',   label: 'Ngày ghi nhận' },
            { col: 'payment_code',     as: 'payment_code',     label: 'Mã phiếu thu' },
            { col: 'return_code',      as: 'return_code',      label: 'Phiếu trả hàng' },
            { col: 'order_code',       as: 'order_code',       label: 'Mã đơn hàng' },
            { col: 'inventory_code',   as: 'inventory_code',   label: 'Phiếu xuất' },
            { col: 'customer_name',    as: 'customer_name',    label: 'Tên KH' },
            { col: 'sale_name',        as: 'sale_name',        label: 'Sale' },
            { col: 'amount_display',   as: 'amount',           func: 'sum', label: 'Giá trị PX (H)' },
            { col: 'collected_amount', as: 'collected_amount', func: 'sum', label: 'Thu tiền (M)' },
            { col: 'debt',             as: 'debt',             func: 'sum', label: 'Còn lại (N)' },
            { col: 'thu_c1_combo',          as: 'thu_c1_combo',          func: 'sum', label: 'Thu Combo' },
            { col: 'thu_c1_bac_thang',      as: 'thu_c1_bac_thang',      func: 'sum', label: 'Thu Bậc thang' },
            { col: 'thu_c1_chua_phan_loai', as: 'thu_c1_chua_phan_loai', func: 'sum', label: 'Thu Chưa phân loại (cặp 1)' },
            { col: 'thu_c2_g20',            as: 'thu_c2_g20',            func: 'sum', label: 'Thu G20' },
            { col: 'thu_c2_phan_phoi',      as: 'thu_c2_phan_phoi',      func: 'sum', label: 'Thu Phân phối' },
            { col: 'thu_c2_chua_phan_loai', as: 'thu_c2_chua_phan_loai', func: 'sum', label: 'Thu Chưa phân loại (cặp 2)' },
            { col: 'thu_c3_kpi',            as: 'thu_c3_kpi',            func: 'sum', label: 'Thu Tính KPI' },
            { col: 'thu_c3_khong_kpi',      as: 'thu_c3_khong_kpi',      func: 'sum', label: 'Thu Không tính KPI' },
            { col: 'thu_c3_chua_phan_loai', as: 'thu_c3_chua_phan_loai', func: 'sum', label: 'Thu Chưa phân loại (cặp 3)' },
            { col: 'effective_date',        as: 'stt',                   computed: true, label: 'STT' },
        ],
        joins: [],
        domains: [],
        group_label: GROUP_LABEL,
        display_index: 3,
        read_options: {},
        roles: [],
        script: DETAIL_SCRIPT,
        description: 'Chi tiết tiền thu (gồm cả thanh toán trả hàng), gom theo line thu.',
    });

    // ── rp.basic: Chi tiết theo sản phẩm ─────────────────────────────────────
    // Cùng bộ cột chứng từ với bảng "Chi tiết tiền thu", tách thêm một cấp theo sản phẩm →
    // 1 dòng / (line thu × sản phẩm). Đây là bảng truy vết: từ một dòng phiếu thu nhìn được
    // tiền rơi vào sản phẩm/danh mục nào.
    // KHÔNG cộng `quantity`: số lượng dòng hàng lặp lại trên mỗi lần thu của cùng phiếu công nợ
    // nên SUM sẽ đếm trùng — bảng này chỉ nói về tiền.
    const productId = await upsertBasic(Basic, BASIC_PRODUCT_NAME, {
        name: BASIC_PRODUCT_NAME,
        model: SOURCE_MODEL,
        orderby: 'effective_date, desc',
        groupby: 'payment_detail_id, doc_type, customer_code, effective_date, payment_code, return_code, order_code, inventory_code, customer_name, sale_name, product_code, product_name, product_category_name, category_level1, category_level2, category_level3',
        timestamp: 'effective_date',
        fields: [
            { col: 'payment_detail_id', as: 'payment_detail_id', label: 'ID line thu' },
            { col: 'doc_type',         as: 'doc_type',         label: 'Loại CT' },
            { col: 'customer_code',    as: 'customer_code',    label: 'Mã KH' },
            { col: 'effective_date',   as: 'effective_date',   label: 'Ngày ghi nhận' },
            { col: 'payment_code',     as: 'payment_code',     label: 'Mã phiếu thu' },
            { col: 'return_code',      as: 'return_code',      label: 'Phiếu trả hàng' },
            { col: 'order_code',       as: 'order_code',       label: 'Mã đơn hàng' },
            { col: 'inventory_code',   as: 'inventory_code',   label: 'Phiếu xuất' },
            { col: 'customer_name',    as: 'customer_name',    label: 'Tên KH' },
            { col: 'sale_name',        as: 'sale_name',        label: 'Sale' },
            { col: 'product_code',     as: 'product_code',     label: 'Mã SP' },
            { col: 'product_name',     as: 'product_name',     label: 'Tên sản phẩm' },
            { col: 'product_category_name', as: 'product_category_name', label: 'Danh mục sản phẩm' },
            { col: 'category_level1',  as: 'category_level1',  label: 'Ngành hàng' },
            { col: 'category_level2',  as: 'category_level2',  label: 'Nhóm hàng' },
            { col: 'category_level3',  as: 'category_level3',  label: 'Nhóm sản phẩm' },
            { col: 'amount_display',   as: 'amount',           func: 'sum', label: 'Giá trị PX (H)' },
            { col: 'collected_amount', as: 'collected_amount', func: 'sum', label: 'Thu tiền (M)' },
            { col: 'debt',             as: 'debt',             func: 'sum', label: 'Còn lại (N)' },
            { col: 'thu_c1_combo',          as: 'thu_c1_combo',          func: 'sum', label: 'Thu Combo' },
            { col: 'thu_c1_bac_thang',      as: 'thu_c1_bac_thang',      func: 'sum', label: 'Thu Bậc thang' },
            { col: 'thu_c1_chua_phan_loai', as: 'thu_c1_chua_phan_loai', func: 'sum', label: 'Thu Chưa phân loại (cặp 1)' },
            { col: 'thu_c2_g20',            as: 'thu_c2_g20',            func: 'sum', label: 'Thu G20' },
            { col: 'thu_c2_phan_phoi',      as: 'thu_c2_phan_phoi',      func: 'sum', label: 'Thu Phân phối' },
            { col: 'thu_c2_chua_phan_loai', as: 'thu_c2_chua_phan_loai', func: 'sum', label: 'Thu Chưa phân loại (cặp 2)' },
            { col: 'thu_c3_kpi',            as: 'thu_c3_kpi',            func: 'sum', label: 'Thu Tính KPI' },
            { col: 'thu_c3_khong_kpi',      as: 'thu_c3_khong_kpi',      func: 'sum', label: 'Thu Không tính KPI' },
            { col: 'thu_c3_chua_phan_loai', as: 'thu_c3_chua_phan_loai', func: 'sum', label: 'Thu Chưa phân loại (cặp 3)' },
            { col: 'product_code',          as: 'stt',                   computed: true, label: 'STT' },
        ],
        joins: [],
        domains: [],
        group_label: GROUP_LABEL,
        display_index: 4,
        read_options: {},
        roles: [],
        script: PRODUCT_SCRIPT,
        description: 'Chi tiết tiền thu tách theo sản phẩm — cột chứng từ như bảng chi tiết tiền thu, kèm 3 cấp danh mục.',
    });

    // ── rp.dashboard ─────────────────────────────────────────────────────────
    const dashboardName = 'Báo cáo đối soát KPI BTNet';
    const dashboardId = await upsertDashboard(Dashboard, dashboardName, {
        name: dashboardName,
        options: {
            code: DASHBOARD_CODE,
            btnet: true,
            description: 'Đối soát tiền thu theo kỳ: phiếu thanh toán công nợ (trả trước ghi nhận theo ngày chứng từ PCN) và phiếu thanh toán trả hàng (ghi số âm). Tiền thu chia về 3 cặp nhóm loại trừ nhau — tổng 3 cặp phải bằng nhau.',
            filters: [
                { label: 'Chủ hàng', field: 'owner', ops: ['='], operator: '=', relationship: { model: 'wh.storer' }, ops_type: 'model-select', display_field: 'name' },
                { label: 'Khách hàng', field: 'customer', ops: ['='], operator: '=', relationship: { model: 'wh.customer' }, ops_type: 'model-select', display_field: 'name' },
                { label: 'Sale', field: 'support', ops: ['='], operator: '=', relationship: { model: 'res.party' }, ops_type: 'model-select', display_field: 'name' },
                // Hai cây danh mục khác nhau, cả hai đều lọc được:
                //  - product_category: danh mục trên hồ sơ sản phẩm (product.category_id), phủ rộng
                //    và là cây người dùng quen tra -> đặt tên "Danh mục sản phẩm". Chọn một danh mục
                //    CHA lấy luôn hàng của mọi danh mục con — model trải cây khi nhận domain
                //    (btd.collection.product._expand_category_domains).
                //  - bt_category: cây 3 cấp khai tay của BTNET, chỉ phủ các sản phẩm đã cấu hình.
                //    Lọc `category` chỉ trúng 1 nhóm lá nên kèm lọc theo tên Ngành hàng (cấp 1).
                // Text filter BẮT BUỘC khai datatype — searchBox gọi f.datatype.toLowerCase()
                // và sẽ ném lỗi nếu thiếu (field không có relationship thì không có đường fallback).
                { label: 'Danh mục sản phẩm', field: 'product_category', ops: ['='], operator: '=', relationship: { model: 'product.category' }, ops_type: 'model-select', display_field: 'name' },
                { label: 'Danh mục BTNET', field: 'category', ops: ['='], operator: '=', relationship: { model: 'bt.category' }, ops_type: 'model-select', display_field: 'name' },
                { label: 'Ngành hàng', field: 'category_level1', ops: ['=', 'iLIKE'], operator: 'iLIKE', datatype: 'varchar', ops_type: 'other' },
            ],
        },
    });

    if (!dashboardId || !kpiId || !breakdownId || !detailId || !productId) return;

    // ── Row 1 — 4 KPI cards ──────────────────────────────────────────────────
    await upsertVisual(Visual, dashboardId, 1, {
        name: 'Số phiếu',
        dashboard: dashboardId,
        ordering: 1,
        size: 'col-md-3',
        type: 'chart-kpi',
        options: {
            data: [{ report: kpiId, y: 'so_phieu', growth: false }],
            icon: 'flaticon-file-2',
            height: 80,
            hide_title: false,
        },
    });

    await upsertVisual(Visual, dashboardId, 2, {
        name: 'Tổng phiếu xuất (H)',
        dashboard: dashboardId,
        ordering: 2,
        size: 'col-md-3',
        type: 'chart-kpi',
        options: {
            data: [{ report: kpiId, y: 'tong_xuat', growth: false }],
            icon: 'flaticon-price-tag',
            height: 80,
            hide_title: false,
        },
    });

    await upsertVisual(Visual, dashboardId, 3, {
        name: 'Thu tiền trong kỳ (M)',
        dashboard: dashboardId,
        ordering: 3,
        size: 'col-md-3',
        type: 'chart-kpi',
        options: {
            data: [{ report: kpiId, y: 'thu_trong_ky', growth: false }],
            icon: 'flaticon-coins',
            height: 80,
            hide_title: false,
        },
    });

    await upsertVisual(Visual, dashboardId, 4, {
        name: 'Công nợ còn lại (N)',
        dashboard: dashboardId,
        ordering: 4,
        size: 'col-md-3',
        type: 'chart-kpi',
        options: {
            data: [{ report: kpiId, y: 'cong_no_con_lai', growth: false }],
            icon: 'flaticon-warning',
            height: 80,
            hide_title: false,
        },
    });

    // ── Row 2 — Bảng đối soát 3 cặp nhóm (9 nhóm + 3 dòng Tổng cặp) ──────────
    await upsertVisual(Visual, dashboardId, 5, {
        name: 'Đối soát tiền thu theo 3 cặp nhóm',
        dashboard: dashboardId,
        ordering: 5,
        size: 'col-md-12',
        type: 'chart-table',
        options: {
            data: [{ report: breakdownId }],
            columns: [
                { key: 'pair_name',  label: 'CẶP NHÓM' },
                { key: 'group_name', label: 'NHÓM' },
                { key: 'by_cash',    label: 'TIỀN THU', align: 'right', format: 'number' },
            ],
        },
    });

    // ── Row 3 — Bảng chi tiết tiền thu (gồm cả thanh toán trả hàng) ───────────
    await upsertVisual(Visual, dashboardId, 6, {
        name: 'Chi tiết tiền thu',
        dashboard: dashboardId,
        ordering: 6,
        size: 'col-md-12',
        type: 'chart-table',
        options: {
            data: [{ report: detailId }],
            page_size: 20,
            searchable: true,
            search_fields: ['customer_code', 'customer_name', 'order_code', 'inventory_code', 'payment_code', 'return_code'],
            exportable: true,
            export_filename: 'bao-cao-doi-soat-kpi-btnet-chi-tiet',
            columns: [
                { key: 'stt',              label: 'STT',            align: 'center', width: '50px' },
                { key: 'doc_type',         label: 'LOẠI CT' },
                { key: 'customer_code',    label: 'MÃ KH' },
                { key: 'effective_date',   label: 'NGÀY GHI NHẬN',  format: 'date' },
                { key: 'payment_code',     label: 'MÃ PHIẾU THU' },
                { key: 'return_code',      label: 'PHIẾU TRẢ HÀNG' },
                { key: 'order_code',       label: 'MÃ ĐƠN HÀNG' },
                { key: 'inventory_code',   label: 'PHIẾU XUẤT' },
                { key: 'customer_name',    label: 'TÊN KH' },
                { key: 'sale_name',        label: 'SALE' },
                { key: 'amount',           label: 'GIÁ TRỊ PX (H)', align: 'right', format: 'number' },
                { key: 'collected_amount', label: 'THU TIỀN (M)',   align: 'right', format: 'number' },
                { key: 'debt',             label: 'CÒN LẠI (N)',    align: 'right', format: 'number' },
                { key: 'thu_c1_combo',          label: 'COMBO',                    align: 'right', format: 'number' },
                { key: 'thu_c1_bac_thang',      label: 'BẬC THANG',                align: 'right', format: 'number' },
                { key: 'thu_c1_chua_phan_loai', label: 'CHƯA PHÂN LOẠI (C/BT)',    align: 'right', format: 'number' },
                { key: 'thu_c2_g20',            label: 'G20',                      align: 'right', format: 'number' },
                { key: 'thu_c2_phan_phoi',      label: 'PHÂN PHỐI',                align: 'right', format: 'number' },
                { key: 'thu_c2_chua_phan_loai', label: 'CHƯA PHÂN LOẠI (G20/PP)',  align: 'right', format: 'number' },
                { key: 'thu_c3_kpi',            label: 'TÍNH KPI',                 align: 'right', format: 'number' },
                { key: 'thu_c3_khong_kpi',      label: 'KHÔNG TÍNH KPI',           align: 'right', format: 'number' },
                { key: 'thu_c3_chua_phan_loai', label: 'CHƯA PHÂN LOẠI (KPI)',     align: 'right', format: 'number' },
            ],
        },
    });

    // ── Row 4 — Bảng chi tiết tiền thu theo sản phẩm ─────────────────────────
    await upsertVisual(Visual, dashboardId, 7, {
        name: 'Chi tiết tiền thu theo sản phẩm',
        dashboard: dashboardId,
        ordering: 7,
        size: 'col-md-12',
        type: 'chart-table',
        options: {
            data: [{ report: productId }],
            page_size: 20,
            searchable: true,
            search_fields: [
                'customer_code', 'customer_name', 'order_code', 'inventory_code', 'payment_code', 'return_code',
                'product_code', 'product_name', 'product_category_name',
                'category_level1', 'category_level2', 'category_level3',
            ],
            exportable: true,
            export_filename: 'bao-cao-doi-soat-kpi-btnet-theo-san-pham',
            columns: [
                { key: 'stt',              label: 'STT',            align: 'center', width: '50px' },
                { key: 'doc_type',         label: 'LOẠI CT' },
                { key: 'customer_code',    label: 'MÃ KH' },
                { key: 'effective_date',   label: 'NGÀY GHI NHẬN',  format: 'date' },
                { key: 'payment_code',     label: 'MÃ PHIẾU THU' },
                { key: 'return_code',      label: 'PHIẾU TRẢ HÀNG' },
                { key: 'order_code',       label: 'MÃ ĐƠN HÀNG' },
                { key: 'inventory_code',   label: 'PHIẾU XUẤT' },
                { key: 'customer_name',    label: 'TÊN KH' },
                { key: 'sale_name',        label: 'SALE' },
                { key: 'product_code',     label: 'MÃ SP' },
                { key: 'product_name',     label: 'TÊN SẢN PHẨM' },
                { key: 'product_category_name', label: 'DANH MỤC SP' },
                { key: 'category_level1',  label: 'NGÀNH HÀNG' },
                { key: 'category_level2',  label: 'NHÓM HÀNG' },
                { key: 'category_level3',  label: 'NHÓM SẢN PHẨM' },
                { key: 'amount',           label: 'GIÁ TRỊ PX (H)', align: 'right', format: 'number' },
                { key: 'collected_amount', label: 'THU TIỀN (M)',   align: 'right', format: 'number' },
                { key: 'debt',             label: 'CÒN LẠI (N)',    align: 'right', format: 'number' },
                { key: 'thu_c1_combo',          label: 'COMBO',                    align: 'right', format: 'number' },
                { key: 'thu_c1_bac_thang',      label: 'BẬC THANG',                align: 'right', format: 'number' },
                { key: 'thu_c1_chua_phan_loai', label: 'CHƯA PHÂN LOẠI (C/BT)',    align: 'right', format: 'number' },
                { key: 'thu_c2_g20',            label: 'G20',                      align: 'right', format: 'number' },
                { key: 'thu_c2_phan_phoi',      label: 'PHÂN PHỐI',                align: 'right', format: 'number' },
                { key: 'thu_c2_chua_phan_loai', label: 'CHƯA PHÂN LOẠI (G20/PP)',  align: 'right', format: 'number' },
                { key: 'thu_c3_kpi',            label: 'TÍNH KPI',                 align: 'right', format: 'number' },
                { key: 'thu_c3_khong_kpi',      label: 'KHÔNG TÍNH KPI',           align: 'right', format: 'number' },
                { key: 'thu_c3_chua_phan_loai', label: 'CHƯA PHÂN LOẠI (KPI)',     align: 'right', format: 'number' },
            ],
        },
    });
};
