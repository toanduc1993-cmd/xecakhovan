/**
 * Idempotent seed của rp_basic / rp_dashboard / rp_visual cho dashboard "Báo cáo toàn kênh".
 *
 * Dữ liệu:
 *   - vw_sale_gt_report (sale.gt.report) — tổng hợp doanh số toàn bộ sale_order.
 *   - vw_btd_target_monthly (btd.target.monthly) — chỉ tiêu vs thực đạt theo tháng.
 *
 * Visuals:
 *   Row 1 — 5 KPI cards: Doanh thu, Số đơn, Số KH, DT TB đơn, DT TB KH.
 *   Row 2 — Combo bar+line "Chỉ tiêu vs Thực đạt" (col-md-6)
 *         + Horizontal bar top 20 nhóm hàng (col-md-6).
 */

const DASHBOARD_CODE = 'btnet-toan-kenh';
const GROUP_LABEL = 'BTNET - Báo cáo toàn kênh';

const BASIC_KPI_NAME = 'BTNET-TK - KPI tổng hợp';
const BASIC_TARGET_MONTHLY_NAME = 'BTNET-TK - Chỉ tiêu vs Thực đạt theo tháng';
const BASIC_CATEGORY_REVENUE_NAME = 'BTNET-TK - Doanh thu theo nhóm hàng (top 20)';
const BASIC_PRODUCT_TREEMAP_NAME = 'BTNET-TK - Doanh thu theo sản phẩm (top 50)';
const BASIC_ORDER_DETAIL_NAME = 'BTNET-TK - Chi tiết đơn hàng (200)';
const BASIC_MEMBER_CHANNEL_NAME = 'BTNET-TK - Doanh thu theo nhóm thành viên tháng';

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

module.exports = async function seedToanKenh(db) {
    const adminCtx = { user: { admin: true, roles: [], username: 'btnet-dashboards-seed-tk' } };
    const Basic = db.getModel('rp.basic', adminCtx);
    const Dashboard = db.getModel('rp.dashboard', adminCtx);
    const Visual = db.getModel('rp.visual', adminCtx);

    // ── rp.basic #1: KPI tổng hợp (doanh thu / đơn / KH / TB đơn / TB KH) ────
    const kpiId = await upsertBasic(Basic, BASIC_KPI_NAME, {
        name: BASIC_KPI_NAME,
        model: 'sale.gt.report.mv',
        orderby: '',
        groupby: '',
        timestamp: 'order_date',
        fields: [
            { col: 'order_code', as: 'total_orders', func: 'count_distinct', label: 'Số lượng đơn hàng toàn kênh' },
            { col: 'customer', as: 'unique_customers', func: 'count_distinct', label: 'Số KH có đơn toàn kênh' },
            { col: 'value_discounted', as: 'total_revenue', func: 'sum', label: 'Doanh thu BTNET toàn kênh' },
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
        description: '5 KPI toàn kênh: doanh thu, đơn, KH + 2 tỉ lệ TB (tính client-side).',
    });

    // ── rp.basic #2: Chỉ tiêu vs Thực đạt theo tháng ─────────────────────────
    const targetId = await upsertBasic(Basic, BASIC_TARGET_MONTHLY_NAME, {
        name: BASIC_TARGET_MONTHLY_NAME,
        model: 'btd.target.monthly',
        orderby: 'month, asc',
        groupby: '',
        timestamp: 'month',
        fields: [
            { col: 'month', as: 'month', label: 'Tháng' },
            { col: 'target_amount', as: 'target_amount', label: 'Chỉ tiêu' },
            { col: 'actual_revenue', as: 'actual_revenue', label: 'Doanh thu' },
            { col: 'completion_pct', as: 'completion_pct', label: '% Hoàn thành' },
        ],
        joins: [],
        domains: [],
        group_label: GROUP_LABEL,
        display_index: 2,
        read_options: {},
        roles: [],
        description: 'Chỉ tiêu (bt_target) vs doanh thu thực đạt theo tháng. Target phân bổ theo tỉ lệ ngày overlap nếu kéo dài nhiều tháng.',
    });

    // ── rp.basic #3: Doanh thu theo nhóm hàng (top 20) ───────────────────────
    const categoryId = await upsertBasic(Basic, BASIC_CATEGORY_REVENUE_NAME, {
        name: BASIC_CATEGORY_REVENUE_NAME,
        model: 'sale.gt.report.mv',
        orderby: 'revenue, desc',
        groupby: 'product_category_name',
        timestamp: 'order_date',
        fields: [
            { col: 'product_category_name', as: 'product_category_name', label: 'Nhóm hàng' },
            { col: 'value_discounted', as: 'revenue', func: 'sum', label: 'Doanh thu' },
        ],
        joins: [],
        domains: [],
        group_label: GROUP_LABEL,
        display_index: 3,
        read_options: { limit: 20 },
        roles: [],
        description: 'Top 20 nhóm hàng theo doanh thu toàn kênh (horizontal bar).',
    });

    // ── rp.basic #4: Treemap top 50 SKU ──────────────────────────────────────
    const productTreemapId = await upsertBasic(Basic, BASIC_PRODUCT_TREEMAP_NAME, {
        name: BASIC_PRODUCT_TREEMAP_NAME,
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
        display_index: 4,
        read_options: { limit: 50 },
        roles: [],
        description: 'Top 50 SKU theo doanh thu — treemap.',
    });

    // ── rp.basic #5: Chi tiết đơn hàng (200 đơn gần nhất) ────────────────────
    // Group theo order_code + order_date + khách hàng → 1 row / đơn.
    const ORDER_DETAIL_SCRIPT = `
for (const r of rows) {
    r.total_value = Number(r.total_value) || 0;
    if (r.order_date) {
        const d = new Date(r.order_date);
        if (!isNaN(d.getTime())) {
            const dd = String(d.getDate()).padStart(2, '0');
            const mm = String(d.getMonth() + 1).padStart(2, '0');
            r.order_date = dd + '/' + mm + '/' + d.getFullYear();
        }
    }
}
`.trim();
    const orderDetailId = await upsertBasic(Basic, BASIC_ORDER_DETAIL_NAME, {
        name: BASIC_ORDER_DETAIL_NAME,
        model: 'sale.gt.report.mv',
        orderby: 'order_date, desc',
        groupby: 'order_code, order_date, cust.code, cust.name',
        timestamp: 'order_date',
        fields: [
            { col: 'order_code', as: 'order_code', label: 'Mã đơn' },
            { col: 'order_date', as: 'order_date', label: 'Ngày' },
            { col: 'cust.code', as: 'cust_code', label: 'Mã KH' },
            { col: 'cust.name', as: 'cust_name', label: 'Tên KH' },
            { col: 'value_discounted', as: 'total_value', func: 'sum', label: 'Thành tiền sau CK (VND)' },
        ],
        joins: [
            { to: 'wh.customer', as: 'cust', by: 'customer', column: 'id' },
        ],
        domains: [],
        group_label: GROUP_LABEL,
        display_index: 5,
        read_options: { limit: 200 },
        roles: [],
        script: ORDER_DETAIL_SCRIPT,
        description: 'Top 200 đơn hàng gần nhất — mỗi row 1 đơn, tổng value_discounted.',
    });

    // ── rp.basic #6: Doanh thu theo nhóm thành viên × tháng ──────────────────
    // Không hardcode filter code/name — để view tự xác định kênh (is_channel flag).
    // View lọc sẵn các nhóm có description LIKE '%kênh%' hoặc các nhóm BTNET-*
    // theo convention. Nếu cần đổi, sửa view btd.member.channel.monthly.
    const memberChannelId = await upsertBasic(Basic, BASIC_MEMBER_CHANNEL_NAME, {
        name: BASIC_MEMBER_CHANNEL_NAME,
        model: 'btd.member.channel.monthly',
        orderby: 'month, asc',
        groupby: 'month, group_name',
        timestamp: 'month',
        fields: [
            { col: 'month', as: 'month', label: 'Tháng' },
            { col: 'group_name', as: 'group_name', label: 'Nhóm thành viên' },
            { col: 'revenue', as: 'revenue', func: 'sum', label: 'Doanh thu' },
        ],
        joins: [],
        domains: [],
        group_label: GROUP_LABEL,
        display_index: 6,
        read_options: {},
        roles: [],
        description: 'Doanh thu theo nhóm thành viên × tháng. Kênh lọc tại view btd.member.channel.monthly.',
    });

    // ── Dashboard ────────────────────────────────────────────────────────────
    const dashboardName = 'Báo cáo toàn kênh';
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

    if (!dashboardId || !kpiId || !targetId || !categoryId
        || !productTreemapId || !orderDetailId || !memberChannelId) return;

    // ── Row 1 — 5 KPI cards ──────────────────────────────────────────────────
    await upsertVisual(Visual, dashboardId, 1, {
        name: 'Doanh thu BTNET toàn kênh',
        dashboard: dashboardId,
        ordering: 1,
        size: 'col-md-2',
        type: 'chart-kpi',
        options: {
            data: [{ report: kpiId, y: 'total_revenue', growth: false }],
            icon: 'flaticon-line-graph',
            height: 80,
            hide_title: true,
        },
    });

    await upsertVisual(Visual, dashboardId, 2, {
        name: 'Số Lượng Đơn Hàng Toàn Kênh',
        dashboard: dashboardId,
        ordering: 2,
        size: 'col-md-2',
        type: 'chart-kpi',
        options: {
            data: [{ report: kpiId, y: 'total_orders', growth: false }],
            icon: 'flaticon-cart',
            height: 80,
            hide_title: true,
        },
    });

    await upsertVisual(Visual, dashboardId, 3, {
        name: 'Số KH Có Đơn Toàn Kênh',
        dashboard: dashboardId,
        ordering: 3,
        size: 'col-md-2',
        type: 'chart-kpi',
        options: {
            data: [{ report: kpiId, y: 'unique_customers', growth: false }],
            icon: 'flaticon-users-1',
            height: 80,
            hide_title: true,
        },
    });

    await upsertVisual(Visual, dashboardId, 4, {
        name: 'Doanh thu trung bình đơn hàng toàn kênh',
        dashboard: dashboardId,
        ordering: 4,
        size: 'col-md-2',
        type: 'chart-kpi',
        options: {
            data: [{ report: kpiId, y: 'avg_order_value', growth: false }],
            icon: 'flaticon-price-tag',
            height: 80,
            hide_title: true,
        },
    });

    await upsertVisual(Visual, dashboardId, 5, {
        name: 'Doanh thu TB KH',
        dashboard: dashboardId,
        ordering: 5,
        size: 'col-md-2',
        type: 'chart-kpi',
        options: {
            data: [{ report: kpiId, y: 'avg_customer_value', growth: false }],
            icon: 'flaticon-coins',
            height: 80,
            hide_title: true,
        },
    });

    // ── Row 2 — Combo Target vs Actual + Top 20 nhóm hàng ────────────────────
    // 6. Combo bar (chỉ tiêu + thực đạt) + line (% hoàn thành) theo tháng.
    await upsertVisual(Visual, dashboardId, 6, {
        name: 'Chỉ tiêu doanh số & Doanh số Thực Đạt',
        dashboard: dashboardId,
        ordering: 6,
        size: 'col-md-6',
        type: 'chart-combo',
        options: {
            height: 360,
            timefill_unit: 'month',
            columnWidth: '55%',
            data: [
                { report: targetId, x: 'month', y: 'target_amount',  label: 'Chỉ Tiêu',      type: 'column' },
                { report: targetId, x: 'month', y: 'actual_revenue', label: 'Doanh thu',     type: 'column' },
                { report: targetId, x: 'month', y: 'completion_pct', label: '% Hoàn thành',  type: 'line' },
            ],
            description: 'Bar: Doanh thu / Chỉ tiêu | Line: % hoàn thành',
        },
    });

    // 7. Horizontal bar — Doanh thu theo nhóm hàng (top 20).
    await upsertVisual(Visual, dashboardId, 7, {
        name: 'Doanh Thu theo nhóm Hàng',
        dashboard: dashboardId,
        ordering: 7,
        size: 'col-md-6',
        type: 'chart-bar',
        options: {
            height: 360,
            horizontal: true,
            barHeight: '75%',
            data: [
                { report: categoryId, x: 'product_category_name', y: 'revenue', label: 'Doanh thu' },
            ],
            cross_filter: { field: 'product_category_name' },
            description: '20 nhóm',
        },
    });

    // ── Row 3 — Treemap sản phẩm + Bảng chi tiết đơn hàng ────────────────────
    // 8. Treemap top 50 SKU.
    await upsertVisual(Visual, dashboardId, 8, {
        name: 'Doanh Thu theo Sản Phẩm',
        dashboard: dashboardId,
        ordering: 8,
        size: 'col-md-6',
        type: 'chart-treemap',
        options: {
            height: 420,
            data: [
                { report: productTreemapId, x: 'product_name', y: 'revenue' },
            ],
            cross_filter: { field: 'product_name' },
            description: 'Top 50 SKU',
        },
    });

    // 9. Bảng chi tiết đơn hàng (200 đơn) + search + pagination.
    await upsertVisual(Visual, dashboardId, 9, {
        name: 'Chi tiết đơn hàng theo khách hàng',
        dashboard: dashboardId,
        ordering: 9,
        size: 'col-md-6',
        type: 'chart-table',
        options: {
            data: [{ report: orderDetailId }],
            height: 480,
            page_size: 20,
            searchable: true,
            search_placeholder: '🔍 Tìm khách hàng...',
            search_fields: ['cust_code', 'cust_name', 'order_code'],
            columns: [
                { key: 'cust_code', label: 'MÃ KH' },
                { key: 'order_date', label: 'NGÀY', format: 'date' },
                { key: 'total_value', label: 'THÀNH TIỀN SAU CK (VND)', align: 'right', format: 'number' },
            ],
            description: '200 đơn hàng',
        },
    });

    // ── Row 4 — Doanh thu theo nhóm thành viên (percent + absolute) ──────────
    // 10. % stacked bar by month × group_name.
    await upsertVisual(Visual, dashboardId, 10, {
        name: 'Tỷ Trọng doanh thu theo Nhóm Thành Viên',
        dashboard: dashboardId,
        ordering: 10,
        size: 'col-md-6',
        type: 'chart-bar',
        options: {
            stack_percent: true,
            show_percent: true,
            height: 360,
            columnWidth: '55%',
            timefill_unit: 'month',
            data: [
                { report: memberChannelId, x: 'month', y: 'revenue', seri: 'group_name', label: 'Doanh thu' },
            ],
            cross_filter: { field: 'group_name', source: 'seri' },
            description: '% theo tháng',
        },
    });

    // 11. Absolute stacked bar by month × group_name.
    await upsertVisual(Visual, dashboardId, 11, {
        name: 'Doanh Thu theo Nhóm Thành Viên',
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
                { report: memberChannelId, x: 'month', y: 'revenue', seri: 'group_name', label: 'Doanh thu' },
            ],
            cross_filter: { field: 'group_name', source: 'seri' },
            description: 'Tuyệt đối theo tháng',
        },
    });
};
