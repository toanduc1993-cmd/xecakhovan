/**
 * Idempotent seed dashboard "BTNET: Khách hàng".
 *
 * Section I — Tổng Quan Thành Viên:
 *   Row 1 — 4 KPI card:
 *     1. Tổng thành viên     (btd.member.monthly, count_distinct customer, filter 4 nhóm primary)
 *     2. Thành viên có đơn    (sale.gt.report.mv, count_distinct customer, filter 4 nhóm BTNET)
 *     3. Tổng lượt visit      (btd.dms.visits, count visits)
 *     4. Tổng đơn hàng        (sale.gt.report.mv, count_distinct order_code, filter 4 nhóm BTNET)
 *   Row 2 — 2 stacked bar:
 *     5. Tăng trưởng Member theo tháng   (reuse BASIC_GROWTH_NAME từ seed.js)
 *     6. Phân bổ Member theo nhóm        (reuse BASIC_GROUP_NAME từ seed.js)
 */

const DASHBOARD_CODE = 'btnet-customers';
const DASHBOARD_NAME = 'BTNET: Khách hàng';
const GROUP_LABEL = 'BTNET - Khách hàng';

const BTNET_GROUP_CODES = ['BTNETKA', 'BTNETSIBUON', 'BTNETSHOP', 'BTNETMC'];
const BTNET_GROUP_IDS = [143, 144, 145, 146];

const BASIC_TOTAL_MEMBERS_NAME = 'BTNET-KH - Tổng thành viên';
const BASIC_GT_KPI_NAME = 'BTNET-KH - KPI GT (mua/đơn)';
const BASIC_VISITS_KPI_NAME = 'BTNET-KH - KPI visits';
const BASIC_FUNNEL_VISITS_NAME = 'BTNET-KH - Funnel visits (visit + tiếp cận)';
const BASIC_FUNNEL_COMBO_NAME = 'BTNET-KH - Funnel mua combo';
const BASIC_FUNNEL_MUALAI_NAME = 'BTNET-KH - Funnel mua lại';

const BASIC_FREQ_COHORT_NAME = 'BTNET-KH - Tần suất mua theo cohort (5 bucket)';

const REUSE_GROWTH_NAME = 'BTNET - Tăng trưởng thành viên';
const REUSE_GROUP_NAME = 'BTNET - Phân bổ thành viên theo nhóm';
const REUSE_VISITS_MONTHLY_NAME = 'BTNET - Viếng thăm theo tháng';
const REUSE_G3_MONTHLY_KPI_NAME = 'BTNET-G3 - KPI theo tháng (monthly view)';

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

async function findBasicId(Basic, name) {
    const r = await Basic.search([['name', '=', name]]);
    return r[0] && r[0].id;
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

module.exports = async function seedCustomers(db) {
    const adminCtx = { user: { admin: true, roles: [], username: 'btnet-dashboards-seed-customers' } };
    const Basic = db.getModel('rp.basic', adminCtx);
    const Dashboard = db.getModel('rp.dashboard', adminCtx);
    const Visual = db.getModel('rp.visual', adminCtx);

    // ── rp.basic ─────────────────────────────────────────────────────────────

    const totalMembersId = await upsertBasic(Basic, BASIC_TOTAL_MEMBERS_NAME, {
        name: BASIC_TOTAL_MEMBERS_NAME,
        model: 'btd.member.monthly',
        orderby: 'total_members,asc',
        groupby: '',
        timestamp: 'month',
        fields: [
            { col: 'customer', as: 'total_members', func: 'count_distinct', label: 'Tổng thành viên' },
        ],
        joins: [],
        domains: [
            ['group_code', 'IN', BTNET_GROUP_CODES],
        ],
        group_label: GROUP_LABEL,
        display_index: 1,
        read_options: {},
        roles: [],
        description: 'KPI tổng thành viên BTNET — count_distinct customer, 4 nhóm primary.',
    });

    const gtKpiId = await upsertBasic(Basic, BASIC_GT_KPI_NAME, {
        name: BASIC_GT_KPI_NAME,
        model: 'sale.gt.report.mv',
        orderby: '',
        groupby: '',
        timestamp: 'order_date',
        fields: [
            { col: 'customer',   as: 'buyers_with_order', func: 'count_distinct', label: 'Thành viên có đơn hàng' },
            { col: 'order_code', as: 'total_orders',      func: 'count_distinct', label: 'Tổng đơn hàng' },
        ],
        joins: [
            { to: 'sale.customer.group.member', as: 'gm', by: 'customer', column: 'customer' },
        ],
        domains: [
            ['gm.customer_group', 'IN', BTNET_GROUP_IDS],
        ],
        group_label: GROUP_LABEL,
        display_index: 2,
        read_options: {},
        roles: [],
        description: 'KPI GT — số KH có đơn, tổng đơn. 4 nhóm BTNET qua join.',
    });

    const visitsKpiId = await upsertBasic(Basic, BASIC_VISITS_KPI_NAME, {
        name: BASIC_VISITS_KPI_NAME,
        model: 'btd.dms.visits',
        orderby: 'total_visits,asc',
        groupby: '',
        timestamp: 'visit_at',
        fields: [
            { col: 'id', as: 'total_visits', func: 'count', label: 'Tổng lượt visit' },
        ],
        joins: [],
        domains: [],
        group_label: GROUP_LABEL,
        display_index: 3,
        read_options: {},
        roles: [],
        description: 'KPI visits — count(id) từ btd.dms.visits.',
    });

    // ── Section II — Funnel chuyển đổi ──────────────────────────────────────

    // Stage "Visit" + "Tiếp cận" dùng chung 1 basic: total_visits + unique_customers
    const funnelVisitsId = await upsertBasic(Basic, BASIC_FUNNEL_VISITS_NAME, {
        name: BASIC_FUNNEL_VISITS_NAME,
        model: 'btd.dms.visits',
        orderby: 'total_visits, desc',
        groupby: '',
        timestamp: 'visit_at',
        fields: [
            { col: 'id',            as: 'total_visits',     func: 'count',          label: 'Tổng lượt visit' },
            { col: 'customer_code', as: 'unique_customers', func: 'count_distinct', label: 'KH tiếp cận' },
        ],
        joins: [],
        domains: [],
        group_label: GROUP_LABEL,
        display_index: 4,
        read_options: {},
        roles: [],
        description: 'Funnel — stage Visit (count) + Tiếp cận (count_distinct customer_code) từ dms_visits.',
    });

    // Stage "Mua combo" — KH visit có đơn hàng (has_order=true). Business có thể
    // tinh chỉnh thành "combo product filter" qua sửa domain nếu cần.
    const funnelComboId = await upsertBasic(Basic, BASIC_FUNNEL_COMBO_NAME, {
        name: BASIC_FUNNEL_COMBO_NAME,
        model: 'btd.dms.visits',
        orderby: 'combo_buyers,asc',
        groupby: '',
        timestamp: 'visit_at',
        fields: [
            { col: 'customer_code', as: 'combo_buyers', func: 'count_distinct', label: 'KH mua combo (has_order)' },
        ],
        joins: [],
        domains: [
            ['has_order', '=', true],
        ],
        group_label: GROUP_LABEL,
        display_index: 5,
        read_options: {},
        roles: [],
        description: 'Funnel — stage Mua combo, placeholder: count_distinct customer trên visit có has_order=true. Business có thể filter theo combo SKU nếu cần.',
    });

    // Stage "Mua lại" — KH có >=2 đơn trong kỳ (repurchase). Script filter client-side.
    const MUALAI_SCRIPT = `
const counts = {};
for (const r of rows) {
    const c = r.customer;
    if (c == null) continue;
    counts[c] = (counts[c] || 0) + 1;
}
let repurchase = 0;
for (const k of Object.keys(counts)) {
    if (counts[k] >= 2) repurchase += 1;
}
rows.length = 0;
rows.push({ repurchase_buyers: repurchase });
`.trim();

    const funnelMualaiId = await upsertBasic(Basic, BASIC_FUNNEL_MUALAI_NAME, {
        name: BASIC_FUNNEL_MUALAI_NAME,
        model: 'sale.gt.report.mv',
        orderby: '',
        // Qualify `customer` với tên bảng để tránh ambiguous với sale_customer_group_member.customer (join alias gm).
        groupby: 'mv_sale_gt_report.customer, order_code',
        timestamp: 'order_date',
        fields: [
            { col: 'mv_sale_gt_report.customer', as: 'customer',   label: 'KH' },
            { col: 'order_code',                 as: 'order_code', label: 'Đơn' },
            { col: 'mv_sale_gt_report.customer', as: 'repurchase_buyers', computed: true, label: 'KH mua lại' },
        ],
        joins: [
            { to: 'sale.customer.group.member', as: 'gm', by: 'customer', column: 'customer' },
        ],
        domains: [
            ['gm.customer_group', 'IN', BTNET_GROUP_IDS],
        ],
        group_label: GROUP_LABEL,
        display_index: 6,
        read_options: {},
        roles: [],
        script: MUALAI_SCRIPT,
        description: 'Funnel — stage Mua lại: count KH có >=2 đơn trong kỳ (BTNET 4 nhóm). Client-side script bucket theo customer. customer qualify bằng mv_sale_gt_report để tránh ambiguous với join gm.customer.',
    });

    // ── Section III — Hành vi thành viên ────────────────────────────────────

    // Cohort frequency — 5 bucket (1/2/3/4/5+ đơn trong tháng) từ btd.gt.monthly.
    const freqCohortId = await upsertBasic(Basic, BASIC_FREQ_COHORT_NAME, {
        name: BASIC_FREQ_COHORT_NAME,
        model: 'btd.gt.monthly',
        orderby: 'month, asc',
        groupby: 'month',
        timestamp: 'month',
        fields: [
            { col: 'month',      as: 'month',      label: 'Tháng' },
            { col: 'freq_1',     as: 'freq_1',     func: 'sum', label: 'Mua 1 lần' },
            { col: 'freq_2',     as: 'freq_2',     func: 'sum', label: 'Mua 2 lần' },
            { col: 'freq_3',     as: 'freq_3',     func: 'sum', label: 'Mua 3 lần' },
            { col: 'freq_4',     as: 'freq_4',     func: 'sum', label: 'Mua 4 lần' },
            { col: 'freq_5plus', as: 'freq_5plus', func: 'sum', label: 'Mua 5+ lần' },
        ],
        joins: [],
        domains: [
            ['customer_group', 'IN', BTNET_GROUP_IDS],
        ],
        group_label: GROUP_LABEL,
        display_index: 7,
        read_options: {},
        roles: [],
        description: 'Cohort tần suất mua theo tháng — 5 bucket (1/2/3/4/5+). SUM qua 4 nhóm BTNET (có overlap khi KH thuộc nhiều nhóm).',
    });

    // Reuse basic có sẵn
    const growthId = await findBasicId(Basic, REUSE_GROWTH_NAME);
    const groupId = await findBasicId(Basic, REUSE_GROUP_NAME);
    const visitMonthlyId = await findBasicId(Basic, REUSE_VISITS_MONTHLY_NAME);
    const g3MonthlyKpiId = await findBasicId(Basic, REUSE_G3_MONTHLY_KPI_NAME);

    // ── rp.dashboard ─────────────────────────────────────────────────────────

    const dashboardId = await upsertDashboard(Dashboard, DASHBOARD_NAME, {
        name: DASHBOARD_NAME,
        options: {
            code: DASHBOARD_CODE,
            btnet: true,
            filters: [
                { label: 'Chủ hàng', field: 'owner', relationship: { model: 'wh.storer' }, ops_type: 'model-select', display_field: 'name' },
                { label: 'Nhóm KH', field: 'group_id', ops: ['='], operator: '=', ops_type: 'model-select', relationship: { model: 'sale.customer.group' }, display_field: 'name' },
            ],
        },
    });

    if (!dashboardId || !totalMembersId || !gtKpiId || !visitsKpiId) return;

    // ── rp.visual — 4 KPI card ───────────────────────────────────────────────

    await upsertVisual(Visual, dashboardId, 1, {
        name: 'Tổng thành viên',
        dashboard: dashboardId,
        ordering: 1,
        size: 'col-md-3',
        type: 'chart-kpi',
        options: {
            data: [{ report: totalMembersId, y: 'total_members', growth: false }],
            icon: 'flaticon-users',
            height: 80,
            hide_title: true,
        },
    });

    await upsertVisual(Visual, dashboardId, 2, {
        name: 'Thành viên có đơn hàng',
        dashboard: dashboardId,
        ordering: 2,
        size: 'col-md-3',
        type: 'chart-kpi',
        options: {
            data: [{ report: gtKpiId, y: 'buyers_with_order', growth: false }],
            subtext: {
                numerator:   { report: gtKpiId,        y: 'buyers_with_order' },
                denominator: { report: totalMembersId, y: 'total_members' },
                multiplier: 100,
                format: 'percent', digits: 0,
                suffix: ' có đơn',
            },
            icon: 'flaticon-cart',
            height: 80,
            hide_title: true,
        },
    });

    await upsertVisual(Visual, dashboardId, 3, {
        name: 'Tổng lượt visit',
        dashboard: dashboardId,
        ordering: 3,
        size: 'col-md-3',
        type: 'chart-kpi',
        options: {
            data: [{ report: visitsKpiId, y: 'total_visits', growth: false }],
            subtext: {
                numerator:   { report: visitsKpiId,    y: 'total_visits' },
                denominator: { report: totalMembersId, y: 'total_members' },
                format: 'decimal', digits: 1,
                suffix: ' visit/member',
            },
            icon: 'flaticon-eye',
            height: 80,
            hide_title: true,
        },
    });

    await upsertVisual(Visual, dashboardId, 4, {
        name: 'Tổng đơn hàng',
        dashboard: dashboardId,
        ordering: 4,
        size: 'col-md-3',
        type: 'chart-kpi',
        options: {
            data: [{ report: gtKpiId, y: 'total_orders', growth: false }],
            icon: 'flaticon-line-graph',
            height: 80,
            hide_title: true,
        },
    });

    // ── rp.visual — 2 chart (reuse basic từ seed.js) ─────────────────────────

    if (growthId) {
        await upsertVisual(Visual, dashboardId, 5, {
            name: 'Tăng trưởng Member theo tháng',
            dashboard: dashboardId,
            ordering: 5,
            size: 'col-md-6',
            type: 'chart-bar',
            options: {
                stack: true,
                height: 360,
                columnWidth: '55%',
                timefill_unit: 'month',
                data: [
                    { report: growthId, x: 'month', y: 'existing_members', label: 'Member cũ active' },
                    { report: growthId, x: 'month', y: 'new_members',      label: 'Member mới' },
                ],
            },
        });
    }

    if (groupId) {
        await upsertVisual(Visual, dashboardId, 6, {
            name: 'Phân bổ Member theo nhóm',
            dashboard: dashboardId,
            ordering: 6,
            size: 'col-md-6',
            type: 'chart-bar',
            options: {
                stack: true,
                show_percent: true,
                height: 360,
                columnWidth: '55%',
                timefill_unit: 'month',
                data: [
                    { report: groupId, x: 'month', y: 'member_count', seri: 'group_name', label: 'Thành viên' },
                ],
            },
        });
    }

    // ── Section II — Funnel chuyển đổi (ordering 7-9) ────────────────────────

    // 7. Funnel chuyển đổi — 5 stages
    await upsertVisual(Visual, dashboardId, 7, {
        name: 'Funnel chuyển đổi',
        dashboard: dashboardId,
        ordering: 7,
        size: 'col-md-4',
        type: 'chart-funnel',
        options: {
            height: 480,
            stages: [
                { label: 'Visit',      report: funnelVisitsId, y: 'total_visits',       color: '#3b82f6' },
                { label: 'Tiếp cận',   report: funnelVisitsId, y: 'unique_customers',   color: '#06b6d4' },
                { label: 'Mua combo',  report: funnelComboId,  y: 'combo_buyers',       color: '#10b981' },
                { label: 'Thành viên', report: totalMembersId, y: 'total_members',      color: '#f59e0b' },
                { label: 'Mua lại',    report: funnelMualaiId, y: 'repurchase_buyers',  color: '#ef4444' },
            ],
        },
    });

    // 8. Conversion Visit → Member (combo: bars Buyers + Visited + line Conversion %)
    if (visitMonthlyId) {
        await upsertVisual(Visual, dashboardId, 8, {
            name: 'Conversion Visit → Member',
            dashboard: dashboardId,
            ordering: 8,
            size: 'col-md-4',
            type: 'chart-combo',
            options: {
                height: 480,
                timefill_unit: 'month',
                columnWidth: '55%',
                data: [
                    { report: visitMonthlyId, x: 'month', y: 'customers_with_order',  label: 'Buyers',       type: 'column' },
                    { report: visitMonthlyId, x: 'month', y: 'customers_visited',     label: 'Visited',      type: 'column' },
                    { report: visitMonthlyId, x: 'month', y: 'visited_with_order_pct', label: 'Conversion %', type: 'line' },
                ],
            },
        });
    }

    // 9. Visit per Member (combo: bars Tổng visit + Unique KH + line Visit/Member)
    if (visitMonthlyId) {
        await upsertVisual(Visual, dashboardId, 9, {
            name: 'Visit per Member',
            dashboard: dashboardId,
            ordering: 9,
            size: 'col-md-4',
            type: 'chart-combo',
            options: {
                height: 480,
                timefill_unit: 'month',
                columnWidth: '55%',
                line_axis: { unit: 'decimal', digits: 1, min: 0 },
                data: [
                    { report: visitMonthlyId, x: 'month', y: 'total_visits',            label: 'Tổng visit',   type: 'column' },
                    { report: visitMonthlyId, x: 'month', y: 'customers_visited',       label: 'Unique KH',    type: 'column' },
                    { report: visitMonthlyId, x: 'month', y: 'avg_visits_per_customer', label: 'Visit/Member', type: 'line' },
                ],
            },
        });
    }

    // ── Section III — Hành vi thành viên (ordering 10-11) ───────────────────

    // 10. Số lần mua theo cohort — stacked bar (5 bucket)
    await upsertVisual(Visual, dashboardId, 10, {
        name: 'Số lần mua theo cohort',
        dashboard: dashboardId,
        ordering: 10,
        size: 'col-md-6',
        type: 'chart-bar',
        options: {
            stack: true,
            height: 360,
            columnWidth: '55%',
            timefill_unit: 'month',
            data: [
                { report: freqCohortId, x: 'month', y: 'freq_1',     label: 'Mua 1 lần' },
                { report: freqCohortId, x: 'month', y: 'freq_2',     label: 'Mua 2 lần' },
                { report: freqCohortId, x: 'month', y: 'freq_3',     label: 'Mua 3 lần' },
                { report: freqCohortId, x: 'month', y: 'freq_4',     label: 'Mua 4 lần' },
                { report: freqCohortId, x: 'month', y: 'freq_5plus', label: 'Mua 5+ lần' },
            ],
        },
    });

    // 11. Tỷ lệ khách có đơn hàng — combo (bar active_buyers + line buyer_ratio %)
    if (g3MonthlyKpiId) {
        await upsertVisual(Visual, dashboardId, 11, {
            name: 'Tỷ lệ khách có đơn hàng',
            dashboard: dashboardId,
            ordering: 11,
            size: 'col-md-6',
            type: 'chart-combo',
            options: {
                height: 360,
                timefill_unit: 'month',
                columnWidth: '55%',
                line_axis: { unit: 'percent', min: 0, max: 100 },
                data: [
                    { report: g3MonthlyKpiId, x: 'month', y: 'active_buyers', label: 'KH có đơn', type: 'column' },
                    { report: g3MonthlyKpiId, x: 'month', y: 'buyer_ratio',   label: 'Tỷ lệ %',    type: 'line' },
                ],
            },
        });
    }
};
