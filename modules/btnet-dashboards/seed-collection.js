/**
 * Idempotent seed của rp_basic / rp_dashboard / rp_visual cho dashboard "Báo cáo thu tiền".
 *
 * Data source: btd.collection.detail (view vw_bt_collection_detail) — 1 row / sale_liability,
 * có sẵn 8 cột phân bổ (dt_* / thu_*) theo 4 nhóm BTNET.
 *
 * Visuals:
 *   Row 1 — 4 KPI cards: Số phiếu / Tổng phiếu xuất H / Thu tiền M / Công nợ còn lại N.
 *   Row 2 — Table "Phân bổ theo nhóm hàng" (5 rows + Tổng, pivot qua script).
 *   Row 3 — Table "Chi tiết phiếu công nợ" (20 columns, pagination 20 rows/page, searchable).
 */

const DASHBOARD_CODE = 'btnet-collection';
const GROUP_LABEL = 'BTNET - Báo cáo thu tiền';

const BASIC_KPI_NAME = 'BTNET-COLLECTION - KPI';
const BASIC_BREAKDOWN_NAME = 'BTNET-COLLECTION - Phân bổ nhóm';
const BASIC_DETAIL_NAME = 'BTNET-COLLECTION - Chi tiết phiếu';

function stringifyJson(obj, keys) {
    const out = Object.assign({}, obj);
    for (const k of keys) {
        if (out[k] !== undefined && out[k] !== null && typeof out[k] !== 'string') {
            out[k] = JSON.stringify(out[k]);
        }
    }
    return out;
}

async function upsertBasic(Basic, matchName, payload) {
    const jsonKeys = ['fields', 'joins', 'domains', 'read_options', 'meta'];
    const data = stringifyJson(payload, jsonKeys);
    const existing = await Basic.search([['name', '=', matchName]]);
    if (existing.length > 0) {
        const id = existing[0].id;
        await Basic.write(Object.assign({ id }, data), { write_only: true });
        return id;
    }
    const created = await Basic.write(data, { write_only: true });
    if (created && created.id) return created.id;
    const again = await Basic.search([['name', '=', matchName]]);
    return again[0] && again[0].id;
}

async function upsertDashboard(Dashboard, matchName, payload) {
    const data = stringifyJson(payload, ['options']);
    const all = await Dashboard.search([['name', '=', matchName]]);
    const code = payload.options && payload.options.code;
    const existing = all.filter(d => !code || (d.options && d.options.code === code));
    if (existing.length > 0) {
        const id = existing[0].id;
        await Dashboard.write(Object.assign({ id }, data), { write_only: true });
        return id;
    }
    const created = await Dashboard.write(data, { write_only: true });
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

// Pivot 1 row (10 SUM cột) thành 5 rows (Combo/Bậc thang/OEM/Khác/Chưa phân loại) + Tổng.
const BREAKDOWN_SCRIPT = `
const row = rows[0] || {};
const groups = [
    { group_name: 'Combo',          by_revenue: Number(row.dt_combo) || 0,          by_cash: Number(row.thu_combo) || 0 },
    { group_name: 'Bậc thang',      by_revenue: Number(row.dt_bac_thang) || 0,      by_cash: Number(row.thu_bac_thang) || 0 },
    { group_name: 'OEM',            by_revenue: Number(row.dt_oem) || 0,            by_cash: Number(row.thu_oem) || 0 },
    { group_name: 'Khác',           by_revenue: Number(row.dt_khac) || 0,           by_cash: Number(row.thu_khac) || 0 },
    { group_name: 'Chưa phân loại', by_revenue: Number(row.dt_chua_phan_loai) || 0, by_cash: Number(row.thu_chua_phan_loai) || 0 },
];
const total = { group_name: 'Tổng', by_revenue: 0, by_cash: 0 };
for (const g of groups) {
    total.by_revenue += g.by_revenue;
    total.by_cash    += g.by_cash;
}
rows.length = 0;
for (const g of groups) rows.push(g);
rows.push(total);
`.trim();

// Thêm STT cho bảng chi tiết. Bucket client-side (không phân trang server vì rp framework
// sẽ phân trang — script chạy sau khi DB trả rows của trang hiện tại).
const DETAIL_SCRIPT = `
for (let i = 0; i < rows.length; i++) {
    rows[i].stt = i + 1;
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
        model: 'btd.collection.detail',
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
        model: 'btd.collection.detail',
        orderby: '',
        groupby: '',
        timestamp: 'effective_date',
        fields: [
            { col: 'dt_combo',           as: 'dt_combo',           func: 'sum', label: 'DT Combo' },
            { col: 'dt_bac_thang',       as: 'dt_bac_thang',       func: 'sum', label: 'DT Bậc thang' },
            { col: 'dt_oem',             as: 'dt_oem',             func: 'sum', label: 'DT OEM' },
            { col: 'dt_khac',            as: 'dt_khac',            func: 'sum', label: 'DT Khác' },
            { col: 'dt_chua_phan_loai',  as: 'dt_chua_phan_loai',  func: 'sum', label: 'DT Chưa phân loại' },
            { col: 'thu_combo',          as: 'thu_combo',          func: 'sum', label: 'Thu Combo' },
            { col: 'thu_bac_thang',      as: 'thu_bac_thang',      func: 'sum', label: 'Thu Bậc thang' },
            { col: 'thu_oem',            as: 'thu_oem',            func: 'sum', label: 'Thu OEM' },
            { col: 'thu_khac',           as: 'thu_khac',           func: 'sum', label: 'Thu Khác' },
            { col: 'thu_chua_phan_loai', as: 'thu_chua_phan_loai', func: 'sum', label: 'Thu Chưa phân loại' },
        ],
        joins: [],
        domains: [],
        group_label: GROUP_LABEL,
        display_index: 2,
        read_options: {},
        roles: [],
        script: BREAKDOWN_SCRIPT,
        description: 'Phân bổ doanh thu/tiền về theo 4 nhóm hàng — pivot client-side.',
    });

    // ── rp.basic: Chi tiết phiếu ─────────────────────────────────────────────
    const detailId = await upsertBasic(Basic, BASIC_DETAIL_NAME, {
        name: BASIC_DETAIL_NAME,
        model: 'btd.collection.detail',
        orderby: 'effective_date, desc',
        groupby: '',
        timestamp: 'effective_date',
        fields: [
            { col: 'customer_code',    as: 'customer_code',    label: 'Mã KH' },
            { col: 'effective_date',   as: 'effective_date',   label: 'Ngày thu' },
            { col: 'payment_code',     as: 'payment_code',     label: 'Mã phiếu thu' },
            { col: 'order_code',       as: 'order_code',       label: 'Mã đơn hàng' },
            { col: 'inventory_code',   as: 'inventory_code',   label: 'Phiếu xuất' },
            { col: 'customer_name',    as: 'customer_name',    label: 'Tên KH' },
            { col: 'sale_name',        as: 'sale_name',        label: 'Sale' },
            { col: 'amount_display',   as: 'amount',           label: 'Giá trị PX (H)' },
            { col: 'collected_amount', as: 'collected_amount', label: 'Thu tiền (M)' },
            { col: 'debt',             as: 'debt',             label: 'Còn lại (N)' },
            { col: 'dt_combo_display',           as: 'dt_combo',           label: 'DT Combo' },
            { col: 'dt_bac_thang_display',       as: 'dt_bac_thang',       label: 'DT Bậc thang' },
            { col: 'dt_oem_display',             as: 'dt_oem',             label: 'DT OEM' },
            { col: 'dt_khac_display',            as: 'dt_khac',            label: 'DT Khác' },
            { col: 'dt_chua_phan_loai_display',  as: 'dt_chua_phan_loai',  label: 'DT Chưa phân loại' },
            { col: 'thu_combo',          as: 'thu_combo',          label: 'Thu Combo' },
            { col: 'thu_bac_thang',      as: 'thu_bac_thang',      label: 'Thu Bậc thang' },
            { col: 'thu_oem',            as: 'thu_oem',            label: 'Thu OEM' },
            { col: 'thu_khac',           as: 'thu_khac',           label: 'Thu Khác' },
            { col: 'thu_chua_phan_loai', as: 'thu_chua_phan_loai', label: 'Thu Chưa phân loại' },
            { col: 'effective_date',     as: 'stt',                computed: true, label: 'STT' },
        ],
        joins: [],
        domains: [],
        group_label: GROUP_LABEL,
        display_index: 3,
        read_options: {},
        roles: [],
        script: DETAIL_SCRIPT,
        description: 'Chi tiết phiếu công nợ — 20 cột theo screenshot; pagination do rp framework xử lý.',
    });

    // ── rp.dashboard ─────────────────────────────────────────────────────────
    const dashboardName = 'Báo cáo thu tiền';
    const dashboardId = await upsertDashboard(Dashboard, dashboardName, {
        name: dashboardName,
        options: {
            code: DASHBOARD_CODE,
            btnet: true,
            description: 'Thống kê tiền thanh toán cho phiếu công nợ theo kỳ. Dữ liệu lấy từ sale_liability + phân bổ nhóm theo product_combo / bt_product_category.',
            filters: [
                { label: 'Chủ hàng', field: 'owner', ops: ['='], operator: '=', relationship: { model: 'wh.storer' }, ops_type: 'model-select', display_field: 'name' },
                { label: 'Khách hàng', field: 'customer', ops: ['='], operator: '=', relationship: { model: 'wh.customer' }, ops_type: 'model-select', display_field: 'name' },
                { label: 'Sale', field: 'support', ops: ['='], operator: '=', relationship: { model: 'res.party' }, ops_type: 'model-select', display_field: 'name' },
            ],
        },
    });

    if (!dashboardId || !kpiId || !breakdownId || !detailId) return;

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

    // ── Row 2 — Bảng phân bổ nhóm hàng (4 rows + Tổng) ───────────────────────
    await upsertVisual(Visual, dashboardId, 5, {
        name: 'Phân bổ theo nhóm hàng',
        dashboard: dashboardId,
        ordering: 5,
        size: 'col-md-12',
        type: 'chart-table',
        options: {
            data: [{ report: breakdownId }],
            columns: [
                { key: 'group_name', label: 'NHÓM' },
                { key: 'by_revenue', label: 'THEO DOANH THU', align: 'right', format: 'number' },
                { key: 'by_cash',    label: 'THEO TIỀN VỀ',   align: 'right', format: 'number' },
            ],
        },
    });

    // ── Row 3 — Bảng chi tiết phiếu công nợ (18 cột) ─────────────────────────
    await upsertVisual(Visual, dashboardId, 6, {
        name: 'Chi tiết phiếu công nợ',
        dashboard: dashboardId,
        ordering: 6,
        size: 'col-md-12',
        type: 'chart-table',
        options: {
            data: [{ report: detailId }],
            page_size: 20,
            searchable: true,
            search_fields: ['customer_code', 'customer_name', 'order_code', 'inventory_code', 'payment_code'],
            exportable: true,
            export_filename: 'bao-cao-thu-tien-chi-tiet',
            columns: [
                { key: 'stt',              label: 'STT',            align: 'center', width: '50px' },
                { key: 'customer_code',    label: 'MÃ KH' },
                { key: 'effective_date',   label: 'NGÀY THU',       format: 'date' },
                { key: 'payment_code',     label: 'MÃ PHIẾU THU' },
                { key: 'order_code',       label: 'MÃ ĐƠN HÀNG' },
                { key: 'inventory_code',   label: 'PHIẾU XUẤT' },
                { key: 'customer_name',    label: 'TÊN KH' },
                { key: 'sale_name',        label: 'SALE' },
                { key: 'amount',           label: 'GIÁ TRỊ PX (H)', align: 'right', format: 'number' },
                { key: 'collected_amount', label: 'THU TIỀN (M)',   align: 'right', format: 'number' },
                { key: 'debt',             label: 'CÒN LẠI (N)',    align: 'right', format: 'number' },
                { key: 'dt_combo',           label: 'DT COMBO',            align: 'right', format: 'number' },
                { key: 'dt_bac_thang',       label: 'DT BẬC THANG',        align: 'right', format: 'number' },
                { key: 'dt_oem',             label: 'DT OEM',              align: 'right', format: 'number' },
                { key: 'dt_khac',            label: 'DT KHÁC',             align: 'right', format: 'number' },
                { key: 'dt_chua_phan_loai',  label: 'DT CHƯA PHÂN LOẠI',   align: 'right', format: 'number' },
                { key: 'thu_combo',          label: 'THU COMBO',           align: 'right', format: 'number' },
                { key: 'thu_bac_thang',      label: 'THU BẬC THANG',       align: 'right', format: 'number' },
                { key: 'thu_oem',            label: 'THU OEM',             align: 'right', format: 'number' },
                { key: 'thu_khac',           label: 'THU KHÁC',            align: 'right', format: 'number' },
                { key: 'thu_chua_phan_loai', label: 'THU CHƯA PHÂN LOẠI',  align: 'right', format: 'number' },
            ],
        },
    });
};
