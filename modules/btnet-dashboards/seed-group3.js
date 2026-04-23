/**
 * Idempotent seed của rp_basic / rp_dashboard / rp_visual cho dashboard "Báo cáo nhóm 3".
 * Dữ liệu:
 *   - sale.gt.report (view vw_sale_gt_report) cho doanh số/đơn hàng.
 *   - btd.dms.visits (view vw_btd_dms_visits) cho số lần viếng thăm KH (từ dms_visits).
 *
 * Visuals:
 *   Row 1 — 6 KPI cards (chart-kpi):
 *     Tổng số lần visit KH (DMS), Doanh thu, Số lượng đơn hàng, Số KH có đơn,
 *     Doanh thu TB đơn hàng, Doanh thu TB KH.
 *   Row 2 — Doanh thu theo tuần (chart-bar) + Doanh thu theo sản phẩm (chart-treemap, top 30 SKU).
 */

const DASHBOARD_CODE = 'btnet-group3';
const GROUP_LABEL = 'BTNET - Báo cáo nhóm 3';

const BASIC_KPI_NAME = 'BTNET-G3 - KPI tổng hợp';
const BASIC_VISITS_NAME = 'BTNET-G3 - Tổng visit KH (DMS)';
const BASIC_WEEKLY_NAME = 'BTNET-G3 - Doanh thu theo tuần';
const BASIC_PRODUCT_NAME = 'BTNET-G3 - Doanh thu theo sản phẩm';
const BASIC_CATEGORY_MONTHLY_NAME = 'BTNET-G3 - Doanh thu theo nhóm hàng - tháng';
const BASIC_PRODUCT_DETAIL_NAME = 'BTNET-G3 - Chi tiết sản phẩm';
const BASIC_PRODUCT_MONTHLY_NAME = 'BTNET-G3 - Doanh thu theo sản phẩm - tháng (top 10)';
const BASIC_WEEKLY_BUYERS_NAME = 'BTNET-G3 - Số KH mua theo tuần';
const BASIC_MONTHLY_KPI_NAME = 'BTNET-G3 - KPI theo tháng (monthly view)';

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

const KPI_SCRIPT = `
for (const r of rows) {
    r.total_orders = Number(r.total_orders) || 0;
    r.unique_customers = Number(r.unique_customers) || 0;
    r.total_revenue = Number(r.total_revenue) || 0;
    r.avg_order_value = r.total_orders > 0 ? r.total_revenue / r.total_orders : 0;
    r.avg_customer_value = r.unique_customers > 0 ? r.total_revenue / r.unique_customers : 0;
}
`.trim();

module.exports = async function seedGroup3(db) {
    const adminCtx = { user: { admin: true, roles: [], username: 'btnet-dashboards-seed-g3' } };
    const Basic = db.getModel('rp.basic', adminCtx);
    const Dashboard = db.getModel('rp.dashboard', adminCtx);
    const Visual = db.getModel('rp.visual', adminCtx);

    const kpiId = await upsertBasic(Basic, BASIC_KPI_NAME, {
        name: BASIC_KPI_NAME,
        model: 'sale.gt.report.mv',
        orderby: '',
        groupby: '',
        timestamp: 'order_date',
        fields: [
            { col: 'order_code', as: 'total_orders', func: 'count_distinct', label: 'Số lượng đơn hàng' },
            { col: 'customer', as: 'unique_customers', func: 'count_distinct', label: 'Số KH có đơn' },
            { col: 'value_discounted', as: 'total_revenue', func: 'sum', label: 'Doanh thu' },
            { col: 'total_revenue', as: 'avg_order_value', computed: true, label: 'Doanh thu TB đơn hàng' },
            { col: 'total_revenue', as: 'avg_customer_value', computed: true, label: 'Doanh thu TB KH' },
        ],
        joins: [],
        domains: [],
        group_label: GROUP_LABEL,
        display_index: 1,
        read_options: {},
        roles: [],
        script: KPI_SCRIPT,
        description: '5 KPI doanh số GT — đơn hàng, khách hàng, doanh thu + 2 tỉ lệ TB. Visit KH lấy từ dms_visits qua báo cáo riêng.',
    });

    const visitsId = await upsertBasic(Basic, BASIC_VISITS_NAME, {
        name: BASIC_VISITS_NAME,
        model: 'btd.dms.visits',
        orderby: 'total_visits,desc',
        groupby: '',
        timestamp: 'visit_at',
        fields: [
            { col: 'id', as: 'total_visits', func: 'count', label: 'Tổng số lần visit KH' },
        ],
        joins: [],
        domains: [],
        group_label: GROUP_LABEL,
        display_index: 1,
        read_options: {},
        roles: [],
        description: 'Tổng số lần viếng thăm KH — đếm từ bảng dms_visits (sync từ DMS) thay vì count order_date.',
    });

    const weeklyId = await upsertBasic(Basic, BASIC_WEEKLY_NAME, {
        name: BASIC_WEEKLY_NAME,
        model: 'sale.gt.report.mv',
        orderby: 'week_start, asc',
        groupby: 'week_start',
        timestamp: 'order_date',
        fields: [
            { col: 'order_date', as: 'week_start', func: 'date_trunc_week', label: 'Tuần bắt đầu' },
            { col: 'value_discounted', as: 'revenue', func: 'sum', label: 'Doanh thu' },
        ],
        joins: [],
        domains: [],
        group_label: GROUP_LABEL,
        display_index: 2,
        read_options: {},
        roles: [],
        description: 'Doanh thu GT rollup theo tuần (date_trunc_week, ICT).',
    });

    const productId = await upsertBasic(Basic, BASIC_PRODUCT_NAME, {
        name: BASIC_PRODUCT_NAME,
        model: 'sale.gt.report.mv',
        orderby: 'revenue, desc',
        groupby: 'product_name',
        timestamp: 'order_date',
        fields: [
            { col: 'product_name', as: 'product_name', label: 'Sản phẩm' },
            { col: 'value_discounted', as: 'revenue', func: 'sum', label: 'Doanh thu' },
        ],
        joins: [],
        domains: [],
        group_label: GROUP_LABEL,
        display_index: 3,
        read_options: { limit: 30 },
        roles: [],
        description: 'Top 30 SKU theo doanh thu — dùng cho treemap.',
    });

    const dashboardName = 'Báo cáo nhóm 3';
    const dashboardId = await upsertDashboard(Dashboard, dashboardName, {
        name: dashboardName,
        options: {
            code: DASHBOARD_CODE,
            btnet: true,
            filters: [
                { label: 'Chủ hàng', field: 'owner', ops: ['='], operator: '=', relationship: { model: 'wh.storer' }, ops_type: 'model-select', display_field: 'name' },
                { label: 'Khách hàng', field: 'customer', ops: ['='], operator: '=', relationship: { model: 'wh.customer' }, ops_type: 'model-select', display_field: 'name' },
                { label: 'Nhóm hàng', field: 'product_category', ops: ['='], operator: '=', relationship: { model: 'bt.category' }, ops_type: 'model-select', display_field: 'display_name' },
            ],
        },
    });

    if (!dashboardId || !kpiId || !visitsId || !weeklyId || !productId) return;

    // ── KPI cards (ordering 1-6) ─────────────────────────────────────────────
    await upsertVisual(Visual, dashboardId, 1, {
        name: 'Tổng số lần visit khách hàng',
        dashboard: dashboardId,
        ordering: 1,
        size: 'col-md-2',
        type: 'chart-kpi',
        options: {
            data: [{ report: visitsId, y: 'total_visits', growth: false }],
            icon: 'flaticon-users',
            height: 80,
            hide_title: true,
        },
    });

    await upsertVisual(Visual, dashboardId, 2, {
        name: 'Doanh thu',
        dashboard: dashboardId,
        ordering: 2,
        size: 'col-md-2',
        type: 'chart-kpi',
        options: {
            data: [{ report: kpiId, y: 'total_revenue', growth: false }],
            icon: 'flaticon-line-graph',
            height: 80,
            hide_title: true,
        },
    });

    await upsertVisual(Visual, dashboardId, 3, {
        name: 'Số lượng đơn hàng',
        dashboard: dashboardId,
        ordering: 3,
        size: 'col-md-2',
        type: 'chart-kpi',
        options: {
            data: [{ report: kpiId, y: 'total_orders', growth: false }],
            icon: 'flaticon-cart',
            height: 80,
            hide_title: true,
        },
    });

    await upsertVisual(Visual, dashboardId, 4, {
        name: 'Số KH có đơn',
        dashboard: dashboardId,
        ordering: 4,
        size: 'col-md-2',
        type: 'chart-kpi',
        options: {
            data: [{ report: kpiId, y: 'unique_customers', growth: false }],
            icon: 'flaticon-users-1',
            height: 80,
            hide_title: true,
        },
    });

    await upsertVisual(Visual, dashboardId, 5, {
        name: 'Doanh thu TB đơn hàng',
        dashboard: dashboardId,
        ordering: 5,
        size: 'col-md-2',
        type: 'chart-kpi',
        options: {
            data: [{ report: kpiId, y: 'avg_order_value', growth: false }],
            icon: 'flaticon-price-tag',
            height: 80,
            hide_title: true,
        },
    });

    await upsertVisual(Visual, dashboardId, 6, {
        name: 'Doanh thu TB KH',
        dashboard: dashboardId,
        ordering: 6,
        size: 'col-md-2',
        type: 'chart-kpi',
        options: {
            data: [{ report: kpiId, y: 'avg_customer_value', growth: false }],
            icon: 'flaticon-coins',
            height: 80,
            hide_title: true,
        },
    });

    // ── Row 2 — Weekly bar + Product treemap ─────────────────────────────────
    await upsertVisual(Visual, dashboardId, 7, {
        name: 'Doanh thu theo tuần',
        dashboard: dashboardId,
        ordering: 7,
        size: 'col-md-6',
        type: 'chart-bar',
        options: {
            height: 360,
            columnWidth: '55%',
            timefill_unit: 'week',
            data: [
                { report: weeklyId, x: 'week_start', y: 'revenue', label: 'Doanh thu' },
            ],
        },
    });

    await upsertVisual(Visual, dashboardId, 8, {
        name: 'Doanh thu theo sản phẩm (Top 30 SKU)',
        dashboard: dashboardId,
        ordering: 8,
        size: 'col-md-6',
        type: 'chart-treemap',
        options: {
            height: 360,
            data: [
                { report: productId, x: 'product_name', y: 'revenue' },
            ],
            cross_filter: { field: 'product_name' },
        },
    });

    // ─── Row 3-4: thêm 4 visuals theo ảnh ────────────────────────────────────

    // 9. Doanh thu theo nhóm hàng theo tháng (thay "tuyến" — sale.gt.report không có zone/tuyến trực tiếp)
    const categoryMonthlyId = await upsertBasic(Basic, BASIC_CATEGORY_MONTHLY_NAME, {
        name: BASIC_CATEGORY_MONTHLY_NAME,
        model: 'sale.gt.report.mv',
        orderby: 'month, asc',
        groupby: 'month, product_category_name',
        timestamp: 'order_date',
        fields: [
            { col: 'order_date', as: 'month', func: 'date_trunc_month', label: 'Tháng' },
            { col: 'product_category_name', as: 'product_category_name', label: 'Nhóm hàng' },
            { col: 'value_discounted', as: 'revenue', func: 'sum', label: 'Doanh thu' },
        ],
        joins: [],
        domains: [],
        group_label: GROUP_LABEL,
        display_index: 4,
        read_options: {},
        roles: [],
        description: 'Doanh thu GT theo tháng × nhóm hàng (product_category_name).',
    });

    // 10. Chi tiết sản phẩm (table) — qty, doanh thu, DT/đơn, % doanh thu
    const PRODUCT_DETAIL_SCRIPT = `
const total = rows.reduce((s, r) => s + (Number(r.revenue) || 0), 0);
rows.sort((a, b) => (Number(b.revenue) || 0) - (Number(a.revenue) || 0));
rows.splice(30);
for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    r.stt = i + 1;
    r.order_count = Number(r.order_count) || 0;
    r.qty_sold = Number(r.qty_sold) || 0;
    r.revenue = Number(r.revenue) || 0;
    r.revenue_per_order = r.order_count > 0 ? r.revenue / r.order_count : 0;
    r.revenue_pct = total > 0 ? (r.revenue / total) * 100 : 0;
}
`.trim();

    const productDetailId = await upsertBasic(Basic, BASIC_PRODUCT_DETAIL_NAME, {
        name: BASIC_PRODUCT_DETAIL_NAME,
        model: 'sale.gt.report.mv',
        orderby: 'revenue, desc',
        groupby: 'product_name, product_code',
        timestamp: 'order_date',
        fields: [
            { col: 'product_name', as: 'product_name', label: 'Tên sản phẩm' },
            { col: 'product_code', as: 'product_code', label: 'Mã SP' },
            { col: 'quantity', as: 'qty_sold', func: 'sum', label: 'SL đặt hàng' },
            { col: 'value_discounted', as: 'revenue', func: 'sum', label: 'Doanh thu' },
            { col: 'order_code', as: 'order_count', func: 'count_distinct', label: 'Số đơn hàng' },
            { col: 'revenue', as: 'stt', computed: true, label: 'STT' },
            { col: 'revenue', as: 'revenue_per_order', computed: true, label: 'DT/Đơn' },
            { col: 'revenue', as: 'revenue_pct', computed: true, label: '% DOANH THU' },
        ],
        joins: [],
        domains: [],
        group_label: GROUP_LABEL,
        display_index: 5,
        read_options: {},
        roles: [],
        script: PRODUCT_DETAIL_SCRIPT,
        description: 'Top 30 sản phẩm: SL, doanh thu, DT/đơn, %DT. Bucket + sort client-side qua script.',
    });

    // 11. Doanh Thu theo Sản Phẩm (stacked bar monthly, top 10 + Khác)
    const PRODUCT_MONTHLY_SCRIPT = `
const TOP_N = 10;
const OTHERS = 'Khác';
const totals = {};
for (const r of rows) {
    const k = r.product_name || OTHERS;
    totals[k] = (totals[k] || 0) + (Number(r.revenue) || 0);
}
const top = Object.entries(totals)
    .sort((a, b) => b[1] - a[1])
    .slice(0, TOP_N)
    .map(e => e[0]);
const topSet = new Set(top);
const merged = {};
for (const r of rows) {
    const sku = topSet.has(r.product_name) ? r.product_name : OTHERS;
    const key = r.month + '::' + sku;
    if (!merged[key]) merged[key] = { month: r.month, product_name: sku, revenue: 0 };
    merged[key].revenue += Number(r.revenue) || 0;
}
rows.length = 0;
for (const v of Object.values(merged)) rows.push(v);
`.trim();

    const productMonthlyId = await upsertBasic(Basic, BASIC_PRODUCT_MONTHLY_NAME, {
        name: BASIC_PRODUCT_MONTHLY_NAME,
        model: 'sale.gt.report.mv',
        orderby: 'month, asc',
        groupby: 'month, product_name',
        timestamp: 'order_date',
        fields: [
            { col: 'order_date', as: 'month', func: 'date_trunc_month', label: 'Tháng' },
            { col: 'product_name', as: 'product_name', label: 'Sản phẩm' },
            { col: 'value_discounted', as: 'revenue', func: 'sum', label: 'Doanh thu' },
        ],
        joins: [],
        domains: [],
        group_label: GROUP_LABEL,
        display_index: 6,
        read_options: {},
        roles: [],
        script: PRODUCT_MONTHLY_SCRIPT,
        description: 'Doanh thu theo tháng × top-10 sản phẩm, còn lại gộp "Khác" qua script.',
    });

    // 12. Tần suất đặt hàng — Số KH mua theo tuần (line chart)
    //      dùng chung với visual 13 "Số thành viên mua" — thêm order_count (số đơn hàng).
    //      Giới hạn KH thuộc 4 nhóm BTNET qua filter gm.customer_group IN [...].
    //      Lưu ý: 1 KH thuộc nhiều nhóm → count_distinct(customer) vẫn đúng,
    //      nhưng count_distinct(order_code) bị duplicate per group → tạm chấp nhận.
    const weeklyBuyersId = await upsertBasic(Basic, BASIC_WEEKLY_BUYERS_NAME, {
        name: BASIC_WEEKLY_BUYERS_NAME,
        model: 'sale.gt.report.mv',
        orderby: 'week_start, asc',
        groupby: 'week_start',
        timestamp: 'order_date',
        fields: [
            { col: 'order_date', as: 'week_start', func: 'date_trunc_week', label: 'Tuần' },
            { col: 'customer', as: 'buyers', func: 'count_distinct', label: 'Số KH mua' },
            { col: 'order_code', as: 'order_count', func: 'count_distinct', label: 'Số lượng đơn hàng' },
        ],
        joins: [
            { to: 'sale.customer.group.member', as: 'gm', by: 'customer', column: 'customer' },
        ],
        domains: [
            ['gm.customer_group', 'IN', [143, 144, 145, 146]],
        ],
        group_label: GROUP_LABEL,
        display_index: 7,
        read_options: {},
        roles: [],
        description: 'Theo tuần: số KH mua + số đơn, giới hạn KH thuộc 4 nhóm BTNET (IDs hardcode).',
    });

    // 13-16. rp.basic dùng btd.gt.monthly cho 3 visual cuối
    // Scope 4 nhóm BTNET ở tầng rp.basic (btd.gt.monthly expose customer_group).
    // Aggregate SUM qua 4 nhóm; ratio (buyer_ratio / retention_rate) recompute
    // client-side trong script từ các counts đã SUM để tránh trung bình lệch.
    // Lưu ý: 1 KH trong 2 nhóm BTNET → đếm trùng trong active_buyers / order_count.
    const MONTHLY_KPI_SCRIPT = `
for (const r of rows) {
    r.active_buyers       = Number(r.active_buyers) || 0;
    r.total_customers     = Number(r.total_customers) || 0;
    r.new_customers       = Number(r.new_customers) || 0;
    r.returning_customers = Number(r.returning_customers) || 0;
    r.buyer_ratio = r.total_customers > 0
        ? +(r.active_buyers / r.total_customers * 100).toFixed(3) : 0;
    const prev_total = r.new_customers + r.returning_customers;
    r.retention_rate = prev_total > 0
        ? +(r.returning_customers / prev_total * 100).toFixed(1) : 0;
}
`.trim();
    const monthlyKpiId = await upsertBasic(Basic, BASIC_MONTHLY_KPI_NAME, {
        name: BASIC_MONTHLY_KPI_NAME,
        model: 'btd.gt.monthly',
        orderby: 'month, asc',
        groupby: 'month',
        timestamp: 'month',
        fields: [
            { col: 'month',               as: 'month',               label: 'Tháng' },
            { col: 'active_buyers',       as: 'active_buyers',       func: 'sum', label: 'Số KH mua' },
            { col: 'total_customers',     as: 'total_customers',     func: 'sum', label: 'Tổng thành viên' },
            { col: 'buyer_ratio',         as: 'buyer_ratio',         computed: true, label: 'Tỷ lệ KH mua (%)' },
            { col: 'retention_rate',      as: 'retention_rate',      computed: true, label: 'Tỷ lệ mua lại (%)' },
            { col: 'inactive_count',      as: 'inactive_count',      func: 'sum', label: 'KH không PS doanh thu' },
            { col: 'order_count',         as: 'order_count',         func: 'sum', label: 'Số đơn' },
            { col: 'new_customers',       as: 'new_customers',       func: 'sum', label: 'KH mới' },
            { col: 'returning_customers', as: 'returning_customers', func: 'sum', label: 'KH cũ' },
            { col: 'new_revenue',         as: 'new_revenue',         func: 'sum', label: 'DT KH mới' },
            { col: 'returning_revenue',   as: 'returning_revenue',   func: 'sum', label: 'DT KH cũ' },
            { col: 'freq_1_order',        as: 'freq_1_order',        func: 'sum', label: 'KH có 1 đơn' },
            { col: 'freq_2_3_orders',     as: 'freq_2_3_orders',     func: 'sum', label: 'KH có 2-3 đơn' },
            { col: 'freq_4_plus_orders',  as: 'freq_4_plus_orders',  func: 'sum', label: 'KH có 4+ đơn' },
            { col: 'recency_lt7',         as: 'recency_lt7',         func: 'sum', label: 'Recency < 7 ngày' },
            { col: 'recency_7_30',        as: 'recency_7_30',        func: 'sum', label: 'Recency 7-30 ngày' },
            { col: 'recency_gt30',        as: 'recency_gt30',        func: 'sum', label: 'Recency > 30 ngày' },
        ],
        joins: [],
        domains: [
            ['customer_group', 'IN', [143, 144, 145, 146]],
        ],
        group_label: GROUP_LABEL,
        display_index: 8,
        read_options: {},
        roles: [],
        script: MONTHLY_KPI_SCRIPT,
        description: 'KPI tháng — SUM qua 4 nhóm BTNET. Ratio recompute client-side từ counts SUMmed.',
    });

    if (!categoryMonthlyId || !productDetailId || !productMonthlyId || !weeklyBuyersId || !monthlyKpiId) return;

    await upsertVisual(Visual, dashboardId, 9, {
        name: 'Doanh thu theo nhóm hàng',
        dashboard: dashboardId,
        ordering: 9,
        size: 'col-md-6',
        type: 'chart-line',
        options: {
            height: 360,
            timefill_unit: 'month',
            data: [
                { report: categoryMonthlyId, x: 'month', y: 'revenue', seri: 'product_category_name', label: 'Nhóm hàng' },
            ],
            cross_filter: { field: 'product_category_name', source: 'seri' },
        },
    });

    await upsertVisual(Visual, dashboardId, 10, {
        name: 'Doanh thu chi tiết theo sản phẩm',
        dashboard: dashboardId,
        ordering: 10,
        size: 'col-md-6',
        type: 'chart-table',
        options: {
            data: [{ report: productDetailId }],
            columns: [
                { key: 'stt', label: 'STT', align: 'center', width: '50px' },
                { key: 'product_name', label: 'TÊN SẢN PHẨM' },
                { key: 'qty_sold', label: 'SL ĐẶT HÀNG', align: 'right', format: 'number' },
                { key: 'revenue', label: 'DOANH THU', align: 'right', format: 'short' },
                { key: 'revenue_per_order', label: 'DT/ĐƠN HÀNG', align: 'right', format: 'short' },
                { key: 'revenue_pct', label: '% DOANH THU', align: 'right', format: 'percent' },
            ],
            cross_filter: { field: 'product_name', row_key: 'product_name' },
        },
    });

    await upsertVisual(Visual, dashboardId, 11, {
        name: 'Doanh thu theo sản phẩm (Top 10 theo tháng)',
        dashboard: dashboardId,
        ordering: 11,
        size: 'col-md-6',
        type: 'chart-bar',
        options: {
            stack: true,
            height: 360,
            columnWidth: '55%',
            timefill_unit: 'month',
            data: [
                { report: productMonthlyId, x: 'month', y: 'revenue', seri: 'product_name', label: 'Doanh thu' },
            ],
            cross_filter: { field: 'product_name', source: 'seri' },
        },
    });

    await upsertVisual(Visual, dashboardId, 12, {
        name: 'Báo cáo tần suất đặt hàng (Số KH mua / tuần)',
        dashboard: dashboardId,
        ordering: 12,
        size: 'col-md-6',
        type: 'chart-line',
        options: {
            height: 360,
            timefill_unit: 'week',
            curve: 'smooth',
            data: [
                { report: weeklyBuyersId, x: 'week_start', y: 'buyers', label: 'Số KH mua' },
            ],
        },
    });

    // ─── Row 5-6: 4 visuals tiếp theo từ ảnh #2 ──────────────────────────────

    // 13. Số thành viên mua (weekly) — dual series: order_count + buyer_count
    await upsertVisual(Visual, dashboardId, 13, {
        name: 'Số thành viên mua',
        dashboard: dashboardId,
        ordering: 13,
        size: 'col-md-6',
        type: 'chart-line',
        options: {
            height: 360,
            timefill_unit: 'week',
            curve: 'smooth',
            data: [
                { report: weeklyBuyersId, x: 'week_start', y: 'order_count', label: 'Số Lượng Đơn Hàng' },
                { report: weeklyBuyersId, x: 'week_start', y: 'buyers',      label: 'Số lượng khách hàng hiện tại' },
            ],
        },
    });

    // 14. Khách hàng / Thành viên (monthly) — buyer_ratio + active_buyers + total_customers
    //     Combo: counts dưới dạng column (trục trái), tỷ lệ là line (trục phải 0-100%).
    await upsertVisual(Visual, dashboardId, 14, {
        name: 'Khách hàng / Thành viên',
        dashboard: dashboardId,
        ordering: 14,
        size: 'col-md-6',
        type: 'chart-combo',
        options: {
            height: 360,
            timefill_unit: 'month',
            columnWidth: '55%',
            data: [
                { report: monthlyKpiId, x: 'month', y: 'active_buyers',   label: 'Số KH mua',            type: 'column' },
                { report: monthlyKpiId, x: 'month', y: 'total_customers', label: 'Tổng thành viên',      type: 'column' },
                { report: monthlyKpiId, x: 'month', y: 'buyer_ratio',     label: 'Tỷ lệ KH Mua/Thành Viên', type: 'line' },
            ],
        },
    });

    // 15. Thành Viên Không PS Doanh Thu (2 tháng)
    await upsertVisual(Visual, dashboardId, 15, {
        name: 'Thành Viên Không PS Doanh Thu (2 tháng)',
        dashboard: dashboardId,
        ordering: 15,
        size: 'col-md-6',
        type: 'chart-line',
        options: {
            height: 360,
            timefill_unit: 'month',
            curve: 'straight',
            data: [
                { report: monthlyKpiId, x: 'month', y: 'inactive_count', label: 'Số KH không có đơn trong 2 tháng liên tiếp' },
            ],
        },
    });

    // 16. Tỷ lệ mua lại (retention rate)
    await upsertVisual(Visual, dashboardId, 16, {
        name: 'Tỷ lệ mua lại',
        dashboard: dashboardId,
        ordering: 16,
        size: 'col-md-6',
        type: 'chart-line',
        options: {
            height: 360,
            timefill_unit: 'month',
            curve: 'smooth',
            percent: true,
            data: [
                { report: monthlyKpiId, x: 'month', y: 'retention_rate', label: '% KH tháng trước quay lại mua trong tháng này' },
            ],
        },
    });

    // ─── Row 7-8: 4 visuals cuối (new vs returning, frequency, recency) ──────

    // 17. Thành viên mua hàng trong tháng (new vs returning — stacked bar)
    await upsertVisual(Visual, dashboardId, 17, {
        name: 'Thành viên mua hàng trong tháng',
        dashboard: dashboardId,
        ordering: 17,
        size: 'col-md-6',
        type: 'chart-bar',
        options: {
            stack: true,
            height: 360,
            columnWidth: '55%',
            timefill_unit: 'month',
            data: [
                { report: monthlyKpiId, x: 'month', y: 'returning_customers', label: 'Khách cũ' },
                { report: monthlyKpiId, x: 'month', y: 'new_customers',       label: 'Khách mới' },
            ],
        },
    });

    // 18. Doanh Thu Khách Cũ - Mới (stacked bar)
    await upsertVisual(Visual, dashboardId, 18, {
        name: 'Doanh Thu Khách Cũ - Mới',
        dashboard: dashboardId,
        ordering: 18,
        size: 'col-md-6',
        type: 'chart-bar',
        options: {
            stack: true,
            height: 360,
            columnWidth: '55%',
            timefill_unit: 'month',
            data: [
                { report: monthlyKpiId, x: 'month', y: 'returning_revenue', label: 'Khách cũ' },
                { report: monthlyKpiId, x: 'month', y: 'new_revenue',       label: 'Khách mới' },
            ],
        },
    });

    // 19. Nhóm KH theo số lượng đơn (Frequency) — stacked bar
    await upsertVisual(Visual, dashboardId, 19, {
        name: 'Nhóm KH theo số lượng đơn (Frequency)',
        dashboard: dashboardId,
        ordering: 19,
        size: 'col-md-6',
        type: 'chart-bar',
        options: {
            stack: true,
            height: 360,
            columnWidth: '55%',
            timefill_unit: 'month',
            data: [
                { report: monthlyKpiId, x: 'month', y: 'freq_1_order',       label: 'KH có 1 đơn' },
                { report: monthlyKpiId, x: 'month', y: 'freq_2_3_orders',    label: 'KH có 2-3 đơn' },
                { report: monthlyKpiId, x: 'month', y: 'freq_4_plus_orders', label: 'KH có 4 đơn trở lên' },
            ],
        },
    });

    // 20. Recency — Nhóm KH theo thời gian mua gần nhất (line chart)
    await upsertVisual(Visual, dashboardId, 20, {
        name: 'Recency — Nhóm KH theo thời gian mua gần nhất',
        dashboard: dashboardId,
        ordering: 20,
        size: 'col-md-6',
        type: 'chart-line',
        options: {
            height: 360,
            timefill_unit: 'month',
            curve: 'smooth',
            data: [
                { report: monthlyKpiId, x: 'month', y: 'recency_lt7',  label: 'Recency dưới 7 ngày' },
                { report: monthlyKpiId, x: 'month', y: 'recency_7_30', label: 'Recency 7-30 ngày' },
                { report: monthlyKpiId, x: 'month', y: 'recency_gt30', label: 'Recency trên 30 ngày' },
            ],
        },
    });
};
