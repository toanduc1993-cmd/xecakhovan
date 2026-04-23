/**
 * Idempotent seed rp_basic / rp_dashboard / rp_visual cho dashboard
 * "BTNET: Viếng thăm" — nguồn dms_visits (sync từ DMS) qua MV
 * mv_btd_dms_visits_monthly.
 *
 * 4 visuals theo thiết kế:
 *   1. Số lượt viếng thăm theo mục đích   — stacked bar (activation + repurchase)
 *   2. Số lượng khách được viếng thăm      — stacked bar (5 bucket visit count)
 *   3. Số lượt viếng thăm TB / Khách       — line
 *   4. Tỷ lệ khách được viếng thăm có đơn  — line
 */

const DASHBOARD_CODE = 'btnet-visits';
const DASHBOARD_NAME = 'BTNET: Viếng thăm';
const GROUP_LABEL = 'BTNET - Viếng thăm';

const BASIC_MONTHLY_NAME = 'BTNET - Viếng thăm theo tháng';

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

module.exports = async function seedVisits(db) {
    const adminCtx = { user: { admin: true, roles: [], username: 'btnet-dashboards-seed-visits' } };
    const Basic = db.getModel('rp.basic', adminCtx);
    const Dashboard = db.getModel('rp.dashboard', adminCtx);
    const Visual = db.getModel('rp.visual', adminCtx);

    const monthlyId = await upsertBasic(Basic, BASIC_MONTHLY_NAME, {
        name: BASIC_MONTHLY_NAME,
        model: 'btd.dms.visits.monthly',
        orderby: 'month, asc',
        groupby: 'month',
        timestamp: 'month',
        fields: [
            { col: 'month',                   as: 'month',                   label: 'Tháng' },
            { col: 'total_visits',            as: 'total_visits',            func: 'sum', label: 'Tổng số lượt visit' },
            { col: 'customers_visited',       as: 'customers_visited',       func: 'sum', label: 'Số KH được visit' },
            { col: 'customers_with_order',    as: 'customers_with_order',    func: 'sum', label: 'Số KH có đơn' },
            { col: 'visits_activation',       as: 'visits_activation',       func: 'sum', label: 'Visit Kích Hoạt' },
            { col: 'visits_repurchase',       as: 'visits_repurchase',       func: 'sum', label: 'Visit Mua Lại' },
            { col: 'cust_1_visit',            as: 'cust_1_visit',            func: 'sum', label: 'Visit 1 lần' },
            { col: 'cust_2_visits',           as: 'cust_2_visits',           func: 'sum', label: 'Visit 2 lần' },
            { col: 'cust_3_visits',           as: 'cust_3_visits',           func: 'sum', label: 'Visit 3 lần' },
            { col: 'cust_4_visits',           as: 'cust_4_visits',           func: 'sum', label: 'Visit 4 lần' },
            { col: 'cust_5plus_visits',       as: 'cust_5plus_visits',       func: 'sum', label: 'Visit 5 lần trở lên' },
            { col: 'avg_visits_per_customer', as: 'avg_visits_per_customer', func: 'avg', label: 'Visit TB / KH' },
            { col: 'visited_with_order_pct',  as: 'visited_with_order_pct',  func: 'avg', label: '% KH có đơn' },
        ],
        joins: [],
        domains: [],
        group_label: GROUP_LABEL,
        display_index: 1,
        read_options: {},
        roles: [],
        description: 'Pre-agg tháng từ dms_visits — phục vụ dashboard BTNET Viếng thăm (4 visual).',
    });

    const dashboardId = await upsertDashboard(Dashboard, DASHBOARD_NAME, {
        name: DASHBOARD_NAME,
        options: {
            code: DASHBOARD_CODE,
            btnet: true,
            filters: [],
        },
    });

    if (!dashboardId || !monthlyId) return;

    // 1. Số lượt viếng thăm theo mục đích — stacked bar
    await upsertVisual(Visual, dashboardId, 1, {
        name: 'Số lượt viếng thăm theo mục đích',
        dashboard: dashboardId,
        ordering: 1,
        size: 'col-md-6',
        type: 'chart-bar',
        options: {
            stack: true,
            height: 360,
            columnWidth: '55%',
            timefill_unit: 'month',
            data: [
                { report: monthlyId, x: 'month', y: 'visits_repurchase', label: 'Visit Mua Lại' },
                { report: monthlyId, x: 'month', y: 'visits_activation', label: 'Visit Kích Hoạt' },
            ],
        },
    });

    // 2. Số lượng khách được viếng thăm — stacked bar phân bổ theo số lần visit
    await upsertVisual(Visual, dashboardId, 2, {
        name: 'Số lượng khách được viếng thăm',
        dashboard: dashboardId,
        ordering: 2,
        size: 'col-md-6',
        type: 'chart-bar',
        options: {
            stack: true,
            height: 360,
            columnWidth: '55%',
            timefill_unit: 'month',
            data: [
                { report: monthlyId, x: 'month', y: 'cust_1_visit',      label: 'Visit 1 lần' },
                { report: monthlyId, x: 'month', y: 'cust_2_visits',     label: 'Visit 2 lần' },
                { report: monthlyId, x: 'month', y: 'cust_3_visits',     label: 'Visit 3 lần' },
                { report: monthlyId, x: 'month', y: 'cust_4_visits',     label: 'Visit 4 lần' },
                { report: monthlyId, x: 'month', y: 'cust_5plus_visits', label: 'Visit 5 lần trở lên' },
            ],
        },
    });

    // 3. Số lượt viếng thăm TB / Khách — line
    await upsertVisual(Visual, dashboardId, 3, {
        name: 'Số lượt viếng thăm TB / Khách',
        dashboard: dashboardId,
        ordering: 3,
        size: 'col-md-6',
        type: 'chart-line',
        options: {
            height: 360,
            timefill_unit: 'month',
            curve: 'smooth',
            data: [
                { report: monthlyId, x: 'month', y: 'avg_visits_per_customer', label: 'visits / khách hàng' },
            ],
        },
    });

    // 4. Tỷ lệ khách được viếng thăm có đơn — line %
    await upsertVisual(Visual, dashboardId, 4, {
        name: 'Tỷ lệ khách được viếng thăm có đơn',
        dashboard: dashboardId,
        ordering: 4,
        size: 'col-md-6',
        type: 'chart-line',
        options: {
            height: 360,
            timefill_unit: 'month',
            curve: 'smooth',
            percent: true,
            data: [
                { report: monthlyId, x: 'month', y: 'visited_with_order_pct', label: '% khách có đơn hàng' },
            ],
        },
    });
};
