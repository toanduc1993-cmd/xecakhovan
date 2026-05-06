/**
 * Idempotent seed dashboard "Chi phí dịch vụ kho FMCG" (transport module).
 * Nguồn: view btd tp.warehouse.cost.monthly (1 row/tháng × kho với 5 KPI).
 *
 * Layout:
 *   Tab overview    — 5 KPI card pinned + 2 chart theo tháng
 *   Tab breakdown   — stacked bar 4 danh mục cost + line % nhân sự
 *   Tab by_warehouse — bảng 5 KPI per kho + 2 horizontal bar so sánh
 *
 * Docs nguồn: modules/transport/docs/report1.md
 */

const DASHBOARD_CODE = 'tp-cost-fmcg';
const DASHBOARD_NAME = 'Chi phí dịch vụ kho FMCG';
const GROUP_LABEL = 'Transport - CP Kho';

const BASIC_KPI_LATEST_NAME   = 'TP-CPKho - KPI latest';
const BASIC_MONTHLY_NAME      = 'TP-CPKho - Theo tháng';
const BASIC_BY_WAREHOUSE_NAME = 'TP-CPKho - Theo warehouse';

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

// Script: KPI latest — pick latest month có data (cost > 0 OR outbound > 0),
// SUM across warehouses, pivot vào 1 row. r.month là Date (DATE column) → dùng moment format.
const KPI_LATEST_SCRIPT = `
const m_ = libs.moment;
const monthKey = (v) => v ? m_(v).format('YYYY-MM-DD') : '';
const monthData = {};
for (const r of rows) {
    const k = monthKey(r.month);
    if (!k) continue;
    if (!monthData[k]) monthData[k] = { total_cost: 0, outbound_weight: 0, outbound_value: 0 };
    monthData[k].total_cost      += Number(r.total_cost) || 0;
    monthData[k].outbound_weight += Number(r.outbound_weight) || 0;
    monthData[k].outbound_value  += Number(r.outbound_value) || 0;
}
const sortedMonths = Object.keys(monthData).sort();
let latest = null;
for (let i = sortedMonths.length - 1; i >= 0; i--) {
    const k = sortedMonths[i];
    const d = monthData[k];
    if (d.total_cost > 0 || d.outbound_weight > 0 || d.outbound_value > 0) { latest = k; break; }
}
if (!latest && sortedMonths.length) latest = sortedMonths[sortedMonths.length - 1];
const latestRows = rows.filter(r => monthKey(r.month) === latest);
let total_cost = 0, labor_cost = 0, equipment_cost = 0, rental_cost = 0, operation_cost = 0;
let avg_stock = 0, outbound_weight = 0, outbound_value = 0, area_m2 = 0;
for (const r of latestRows) {
    total_cost     += Number(r.total_cost) || 0;
    labor_cost     += Number(r.labor_cost) || 0;
    equipment_cost += Number(r.equipment_cost) || 0;
    rental_cost    += Number(r.rental_cost) || 0;
    operation_cost += Number(r.operation_cost) || 0;
    avg_stock      += Number(r.avg_stock_weight) || 0;
    outbound_weight += Number(r.outbound_weight) || 0;
    outbound_value += Number(r.outbound_value) || 0;
    area_m2        += Number(r.area_m2) || 0;
}
const cost_per_kg_stock    = avg_stock > 0       ? +(total_cost / avg_stock).toFixed(0)        : 0;
const cost_per_kg_outbound = outbound_weight > 0 ? +(total_cost / outbound_weight).toFixed(0)  : 0;
const cost_per_m2          = area_m2 > 0         ? +(total_cost / area_m2).toFixed(0)          : 0;
const labor_ratio_pct      = total_cost > 0      ? +(labor_cost * 100 / total_cost).toFixed(2) : 0;
const cost_to_value_pct    = outbound_value > 0  ? +(total_cost * 100 / outbound_value).toFixed(2) : 0;
rows.length = 0;
rows.push({
    latest_month: latest,
    total_cost, labor_cost, equipment_cost, rental_cost, operation_cost,
    avg_stock, outbound_weight, outbound_value, area_m2,
    cost_per_kg_stock, cost_per_kg_outbound, cost_per_m2, labor_ratio_pct, cost_to_value_pct,
});
`.trim();

module.exports = async function seedTransportCostDashboard(db) {
    const adminCtx = { user: { admin: true, roles: [], username: 'transport-seed-cost-dashboard' } };
    const Basic = db.getModel('rp.basic', adminCtx);
    const Dashboard = db.getModel('rp.dashboard', adminCtx);
    const Visual = db.getModel('rp.visual', adminCtx);

    // ── rp.basic ─────────────────────────────────────────────────────────────

    const kpiLatestId = await upsertBasic(Basic, BASIC_KPI_LATEST_NAME, {
        name: BASIC_KPI_LATEST_NAME,
        model: 'tp.warehouse.cost.monthly',
        orderby: 'month, desc',
        groupby: 'month, warehouse',
        timestamp: 'month',
        fields: [
            { col: 'month',              as: 'month',              label: 'Tháng' },
            { col: 'warehouse',          as: 'warehouse',          label: 'Kho' },
            { col: 'total_cost',         as: 'total_cost',         func: 'sum', label: 'Tổng CP' },
            { col: 'labor_cost',         as: 'labor_cost',         func: 'sum', label: 'CP nhân sự' },
            { col: 'equipment_cost',     as: 'equipment_cost',     func: 'sum', label: 'CP thiết bị' },
            { col: 'rental_cost',        as: 'rental_cost',        func: 'sum', label: 'CP thuê kho' },
            { col: 'operation_cost',     as: 'operation_cost',     func: 'sum', label: 'CP vận hành' },
            { col: 'avg_stock_weight',   as: 'avg_stock_weight',   func: 'sum', label: 'Tồn TB' },
            { col: 'outbound_weight',    as: 'outbound_weight',    func: 'sum', label: 'Xuất (kg)' },
            { col: 'outbound_value',     as: 'outbound_value',     func: 'sum', label: 'Giá trị xuất' },
            { col: 'area_m2',            as: 'area_m2',            func: 'sum', label: 'Diện tích' },
            { col: 'total_cost',         as: 'cost_per_kg_stock',    computed: true, label: 'CP/kg tồn' },
            { col: 'total_cost',         as: 'cost_per_kg_outbound', computed: true, label: 'CP/kg xuất' },
            { col: 'total_cost',         as: 'cost_per_m2',          computed: true, label: 'CP/m²' },
            { col: 'total_cost',         as: 'labor_ratio_pct',      computed: true, label: '% nhân sự' },
            { col: 'total_cost',         as: 'cost_to_value_pct',    computed: true, label: '% CP/giá trị' },
            { col: 'month',              as: 'latest_month',         computed: true, label: 'Latest month' },
        ],
        joins: [],
        domains: [],
        group_label: GROUP_LABEL,
        display_index: 1,
        read_options: {},
        roles: [],
        script: KPI_LATEST_SCRIPT,
        description: 'KPI latest month (5 chỉ số + cost breakdown). Script filter tháng mới nhất + SUM qua kho + tính ratio.',
    });

    const monthlyId = await upsertBasic(Basic, BASIC_MONTHLY_NAME, {
        name: BASIC_MONTHLY_NAME,
        model: 'tp.warehouse.cost.monthly',
        orderby: 'month, asc',
        groupby: 'month',
        timestamp: 'month',
        fields: [
            { col: 'month',              as: 'month',              label: 'Tháng' },
            { col: 'total_cost',         as: 'total_cost',         func: 'sum', label: 'Tổng CP' },
            { col: 'labor_cost',         as: 'labor_cost',         func: 'sum', label: 'CP nhân sự' },
            { col: 'equipment_cost',     as: 'equipment_cost',     func: 'sum', label: 'CP thiết bị' },
            { col: 'rental_cost',        as: 'rental_cost',        func: 'sum', label: 'CP thuê kho' },
            { col: 'operation_cost',     as: 'operation_cost',     func: 'sum', label: 'CP vận hành' },
            { col: 'avg_stock_weight',   as: 'avg_stock_weight',   func: 'sum', label: 'Tồn TB' },
            { col: 'outbound_weight',    as: 'outbound_weight',    func: 'sum', label: 'Xuất (kg)' },
            { col: 'outbound_value',     as: 'outbound_value',     func: 'sum', label: 'Giá trị xuất' },
            { col: 'total_cost',         as: 'cost_per_kg_stock',    computed: true, label: 'CP/kg tồn' },
            { col: 'total_cost',         as: 'cost_per_kg_outbound', computed: true, label: 'CP/kg xuất' },
            { col: 'total_cost',         as: 'labor_ratio_pct',      computed: true, label: '% nhân sự' },
            { col: 'total_cost',         as: 'cost_to_value_pct',    computed: true, label: '% CP/giá trị' },
        ],
        joins: [],
        domains: [],
        group_label: GROUP_LABEL,
        display_index: 2,
        read_options: {},
        roles: [],
        script: `
for (const r of rows) {
    const total_cost = Number(r.total_cost) || 0;
    const avg_stock = Number(r.avg_stock_weight) || 0;
    const out_w = Number(r.outbound_weight) || 0;
    const out_v = Number(r.outbound_value) || 0;
    const labor = Number(r.labor_cost) || 0;
    r.cost_per_kg_stock    = avg_stock > 0 ? +(total_cost / avg_stock).toFixed(0) : 0;
    r.cost_per_kg_outbound = out_w > 0     ? +(total_cost / out_w).toFixed(0)     : 0;
    r.labor_ratio_pct      = total_cost > 0 ? +(labor * 100 / total_cost).toFixed(2) : 0;
    r.cost_to_value_pct    = out_v > 0     ? +(total_cost * 100 / out_v).toFixed(4) : 0;
}
`.trim(),
        description: 'Theo tháng — SUM qua kho + ratio recompute từ aggregated totals.',
    });

    const byWarehouseId = await upsertBasic(Basic, BASIC_BY_WAREHOUSE_NAME, {
        name: BASIC_BY_WAREHOUSE_NAME,
        model: 'tp.warehouse.cost.monthly',
        orderby: 'total_cost, desc',
        groupby: 'warehouse, warehouse_code, warehouse_name',
        timestamp: 'month',
        fields: [
            { col: 'warehouse',        as: 'warehouse',        label: 'Kho' },
            { col: 'warehouse_code',   as: 'warehouse_code',   label: 'Mã kho' },
            { col: 'warehouse_name',   as: 'warehouse_name',   label: 'Tên kho' },
            { col: 'total_cost',       as: 'total_cost',       func: 'sum', label: 'Tổng CP' },
            { col: 'labor_cost',       as: 'labor_cost',       func: 'sum', label: 'CP nhân sự' },
            { col: 'avg_stock_weight', as: 'avg_stock_weight', func: 'sum', label: 'Tồn TB' },
            { col: 'outbound_weight',  as: 'outbound_weight',  func: 'sum', label: 'Xuất (kg)' },
            { col: 'outbound_value',   as: 'outbound_value',   func: 'sum', label: 'Giá trị xuất' },
            { col: 'area_m2',          as: 'area_m2',          func: 'avg', label: 'Diện tích' },
            { col: 'total_cost',       as: 'cost_per_kg_stock',    computed: true, label: 'CP/kg tồn' },
            { col: 'total_cost',       as: 'cost_per_kg_outbound', computed: true, label: 'CP/kg xuất' },
            { col: 'total_cost',       as: 'cost_per_m2',          computed: true, label: 'CP/m²' },
            { col: 'total_cost',       as: 'labor_ratio_pct',      computed: true, label: '% nhân sự' },
            { col: 'total_cost',       as: 'cost_to_value_pct',    computed: true, label: '% CP/giá trị' },
        ],
        joins: [],
        domains: [],
        group_label: GROUP_LABEL,
        display_index: 3,
        read_options: {},
        roles: [],
        script: `
for (const r of rows) {
    const total_cost = Number(r.total_cost) || 0;
    const avg_stock = Number(r.avg_stock_weight) || 0;
    const out_w = Number(r.outbound_weight) || 0;
    const out_v = Number(r.outbound_value) || 0;
    const labor = Number(r.labor_cost) || 0;
    const area = Number(r.area_m2) || 0;
    r.cost_per_kg_stock    = avg_stock > 0 ? +(total_cost / avg_stock).toFixed(0) : 0;
    r.cost_per_kg_outbound = out_w > 0     ? +(total_cost / out_w).toFixed(0)     : 0;
    r.cost_per_m2          = area > 0      ? +(total_cost / area).toFixed(0)      : 0;
    r.labor_ratio_pct      = total_cost > 0 ? +(labor * 100 / total_cost).toFixed(2) : 0;
    r.cost_to_value_pct    = out_v > 0     ? +(total_cost * 100 / out_v).toFixed(4) : 0;
}
`.trim(),
        description: 'Per-warehouse aggregated qua toàn bộ kỳ + ratio recompute.',
    });

    // ── rp.dashboard ─────────────────────────────────────────────────────────

    const dashboardId = await upsertDashboard(Dashboard, DASHBOARD_NAME, {
        name: DASHBOARD_NAME,
        options: {
            code: DASHBOARD_CODE,
            transport: true,
            filters: [
                { label: 'Kho', field: 'warehouse', ops: ['='], operator: '=', ops_type: 'model-select', relationship: { model: 'wh.warehouse' }, display_field: 'name' },
            ],
            tabs: [
                { id: 'overview',     label: 'Tổng quan' },
                { id: 'breakdown',    label: 'Cơ cấu chi phí' },
                { id: 'by_warehouse', label: 'So sánh kho' },
            ],
        },
    });

    if (!dashboardId || !kpiLatestId || !monthlyId || !byWarehouseId) return;

    // ── Row 1: 5 KPI card (pinned = hiện mọi tab) ────────────────────────────

    await upsertVisual(Visual, dashboardId, 1, {
        name: 'CP / kg lưu kho',
        dashboard: dashboardId, ordering: 1, size: 'col-md',
        type: 'chart-kpi',
        options: {
            tab: '*', row: 1,
            data: [{ report: kpiLatestId, y: 'cost_per_kg_stock', growth: false }],
            subtext: ' VNĐ/kg',
            icon: 'flaticon2-box-1', height: 90, hide_title: true,
        },
    });

    await upsertVisual(Visual, dashboardId, 2, {
        name: 'CP / kg xuất',
        dashboard: dashboardId, ordering: 2, size: 'col-md',
        type: 'chart-kpi',
        options: {
            tab: '*', row: 1,
            data: [{ report: kpiLatestId, y: 'cost_per_kg_outbound', growth: false }],
            subtext: ' VNĐ/kg',
            icon: 'flaticon2-delivery-truck', height: 90, hide_title: true,
        },
    });

    await upsertVisual(Visual, dashboardId, 3, {
        name: 'CP / m²',
        dashboard: dashboardId, ordering: 3, size: 'col-md',
        type: 'chart-kpi',
        options: {
            tab: '*', row: 1,
            data: [{ report: kpiLatestId, y: 'cost_per_m2', growth: false }],
            subtext: ' VNĐ/m²',
            icon: 'flaticon2-architecture-and-city', height: 90, hide_title: true,
        },
    });

    await upsertVisual(Visual, dashboardId, 4, {
        name: '% CP nhân sự',
        dashboard: dashboardId, ordering: 4, size: 'col-md',
        type: 'chart-kpi',
        options: {
            tab: '*', row: 1,
            data: [{ report: kpiLatestId, y: 'labor_ratio_pct', growth: false }],
            subtext: '%',
            icon: 'flaticon-users', height: 90, hide_title: true,
        },
    });

    await upsertVisual(Visual, dashboardId, 5, {
        name: '% CP / giá trị xuất',
        dashboard: dashboardId, ordering: 5, size: 'col-md',
        type: 'chart-kpi',
        options: {
            tab: '*', row: 1,
            data: [{ report: kpiLatestId, y: 'cost_to_value_pct', growth: false }],
            subtext: '%',
            icon: 'flaticon2-graph-1', height: 90, hide_title: true,
        },
    });

    // ── Tab overview: 2 chart theo tháng ────────────────────────────────────

    await upsertVisual(Visual, dashboardId, 6, {
        name: 'Tổng CP kho theo tháng',
        dashboard: dashboardId, ordering: 6, size: 'col-md-6',
        type: 'chart-bar',
        options: {
            tab: 'overview', row: 2,
            height: 320,
            columnWidth: '55%',
            timefill_unit: 'month',
            data: [
                { report: monthlyId, x: 'month', y: 'total_cost', label: 'Tổng CP' },
            ],
        },
    });

    await upsertVisual(Visual, dashboardId, 7, {
        name: 'CP/kg xuất theo tháng',
        dashboard: dashboardId, ordering: 7, size: 'col-md-6',
        type: 'chart-line',
        options: {
            tab: 'overview', row: 2,
            height: 320,
            timefill_unit: 'month',
            curve: 'smooth',
            data: [
                { report: monthlyId, x: 'month', y: 'cost_per_kg_outbound', label: 'CP/kg xuất' },
                { report: monthlyId, x: 'month', y: 'cost_per_kg_stock',    label: 'CP/kg tồn' },
            ],
        },
    });

    // ── Tab breakdown: stacked 4 category + % nhân sự ───────────────────────

    await upsertVisual(Visual, dashboardId, 8, {
        name: 'Cơ cấu chi phí kho theo tháng',
        dashboard: dashboardId, ordering: 8, size: 'col-md-12',
        type: 'chart-bar',
        options: {
            tab: 'breakdown', row: 3,
            stack: true,
            height: 380,
            columnWidth: '55%',
            timefill_unit: 'month',
            data: [
                { report: monthlyId, x: 'month', y: 'labor_cost',     label: 'Nhân sự' },
                { report: monthlyId, x: 'month', y: 'equipment_cost', label: 'Thiết bị' },
                { report: monthlyId, x: 'month', y: 'rental_cost',    label: 'Thuê kho' },
                { report: monthlyId, x: 'month', y: 'operation_cost', label: 'Vận hành' },
            ],
        },
    });

    await upsertVisual(Visual, dashboardId, 9, {
        name: '% CP nhân sự theo tháng',
        dashboard: dashboardId, ordering: 9, size: 'col-md-6',
        type: 'chart-line',
        options: {
            tab: 'breakdown', row: 4,
            height: 300,
            timefill_unit: 'month',
            curve: 'smooth',
            percent: true,
            data: [
                { report: monthlyId, x: 'month', y: 'labor_ratio_pct', label: '% nhân sự' },
            ],
        },
    });

    await upsertVisual(Visual, dashboardId, 10, {
        name: '% CP / giá trị xuất theo tháng',
        dashboard: dashboardId, ordering: 10, size: 'col-md-6',
        type: 'chart-line',
        options: {
            tab: 'breakdown', row: 4,
            height: 300,
            timefill_unit: 'month',
            curve: 'smooth',
            data: [
                { report: monthlyId, x: 'month', y: 'cost_to_value_pct', label: '% CP/giá trị' },
            ],
        },
    });

    // ── Tab by_warehouse: table + 2 horizontal bar ─────────────────────────

    await upsertVisual(Visual, dashboardId, 11, {
        name: '5 KPI theo kho',
        dashboard: dashboardId, ordering: 11, size: 'col-md-12',
        type: 'chart-table',
        options: {
            tab: 'by_warehouse', row: 5,
            data: [{ report: byWarehouseId }],
            columns: [
                { key: 'warehouse_name',      label: 'KHO' },
                { key: 'total_cost',          label: 'TỔNG CP',         align: 'right', format: 'short' },
                { key: 'cost_per_kg_stock',   label: 'CP/KG TỒN',       align: 'right', format: 'number' },
                { key: 'cost_per_kg_outbound',label: 'CP/KG XUẤT',      align: 'right', format: 'number' },
                { key: 'cost_per_m2',         label: 'CP/M²',           align: 'right', format: 'number' },
                { key: 'labor_ratio_pct',     label: '% NHÂN SỰ',       align: 'right', format: 'percent' },
                { key: 'cost_to_value_pct',   label: '% CP/GIÁ TRỊ',    align: 'right', format: 'percent' },
            ],
            cross_filter: { field: 'warehouse', row_key: 'warehouse' },
        },
    });

    await upsertVisual(Visual, dashboardId, 12, {
        name: 'CP/m² so sánh kho',
        dashboard: dashboardId, ordering: 12, size: 'col-md-6',
        type: 'chart-bar',
        options: {
            tab: 'by_warehouse', row: 6,
            horizontal: true,
            height: 320,
            barHeight: '55%',
            colors: ['#3b82f6'],
            data: [{ report: byWarehouseId, x: 'warehouse_name', y: 'cost_per_m2', label: 'CP/m²' }],
        },
    });

    await upsertVisual(Visual, dashboardId, 13, {
        name: 'CP/kg xuất so sánh kho',
        dashboard: dashboardId, ordering: 13, size: 'col-md-6',
        type: 'chart-bar',
        options: {
            tab: 'by_warehouse', row: 6,
            horizontal: true,
            height: 320,
            barHeight: '55%',
            colors: ['#f59e0b'],
            data: [{ report: byWarehouseId, x: 'warehouse_name', y: 'cost_per_kg_outbound', label: 'CP/kg xuất' }],
        },
    });
};
