/**
 * Idempotent seed của rp_basic / rp_dashboard / rp_visual cho dashboard "Báo cáo thành viên BTNET".
 * Chạy mỗi lần module init — upsert theo key match, không tạo trùng.
 */

const DASHBOARD_CODE = 'btnet-members';
const GROUP_LABEL = 'BTNET Dashboards';

const BTNET_GROUP_CODES = [
    "BTNETKA",
    "BTNETSIBUON",
    "BTNETSHOP",
    "BTNETMC"
];

const BASIC_GROWTH_NAME = 'BTNET - Tăng trưởng thành viên';
const BASIC_GROUP_NAME = 'BTNET - Phân bổ thành viên theo nhóm';

function stringifyJson(obj, keys){
    const out = Object.assign({}, obj);
    for (const k of keys){
        if (out[k] !== undefined && out[k] !== null && typeof out[k] !== 'string'){
            out[k] = JSON.stringify(out[k]);
        }
    }
    return out;
}

async function upsertBasic(Basic, matchName, payload){
    const jsonKeys = ['fields', 'joins', 'domains', 'read_options', 'meta'];
    const data = stringifyJson(payload, jsonKeys);
    const existing = await Basic.search([['name', '=', matchName]]);
    if (existing.length > 0){
        const id = existing[0].id;
        await Basic.write(Object.assign({id}, data), {write_only: true});
        return id;
    }
    const created = await Basic.write(data, {write_only: true});
    if (created && created.id) return created.id;
    const again = await Basic.search([['name', '=', matchName]]);
    return again[0] && again[0].id;
}

async function upsertDashboard(Dashboard, matchName, payload){
    const data = stringifyJson(payload, ['options']);
    const all = await Dashboard.search([['name', '=', matchName]]);
    const code = payload.options && payload.options.code;
    const existing = all.filter(d => !code || (d.options && d.options.code === code));
    if (existing.length > 0){
        const id = existing[0].id;
        await Dashboard.write(Object.assign({id}, data), {write_only: true});
        return id;
    }
    const created = await Dashboard.write(data, {write_only: true});
    if (created && created.id) return created.id;
    const again = await Dashboard.search([['name', '=', matchName]]);
    return again[0] && again[0].id;
}

async function upsertVisual(Visual, dashboardId, ordering, payload){
    const data = stringifyJson(payload, ['options']);
    const existing = await Visual.search([
        ['dashboard', '=', dashboardId],
        ['ordering', '=', ordering],
    ]);
    if (existing.length > 0){
        const id = existing[0].id;
        await Visual.write(Object.assign({id}, data));
        return id;
    }
    const created = await Visual.write(data);
    return created && created.id;
}

module.exports = async function seed(db){
    const adminCtx = {user: {admin: true, roles: [], username: 'btnet-dashboards-seed'}};
    const Basic = db.getModel('rp.basic', adminCtx);
    const Dashboard = db.getModel('rp.dashboard', adminCtx);
    const Visual = db.getModel('rp.visual', adminCtx);

    const growthDomains = [['group_code', 'IN', BTNET_GROUP_CODES]];
    const groupDomains = [
        ['group_code', 'IN', BTNET_GROUP_CODES],
        ['is_primary', '=', 1],
    ];

    const growthId = await upsertBasic(Basic, BASIC_GROWTH_NAME, {
        name: BASIC_GROWTH_NAME,
        model: 'btd.member.monthly',
        orderby: 'month',
        groupby: 'month',
        timestamp: 'month',
        fields: [
            {col: 'month', as: 'month', label: 'Tháng'},
            {col: 'existing_members', as: 'existing_members', label: 'Member cũ'},
            {col: 'new_members', as: 'new_members', label: 'Member mới'},
        ],
        joins: [],
        domains: growthDomains,
        group_label: GROUP_LABEL,
        display_index: 1,
        read_options: {},
        roles: [],
        description: 'Tăng trưởng thành viên BTNET theo tháng (member cũ + member mới).',
    });

    const groupId = await upsertBasic(Basic, BASIC_GROUP_NAME, {
        name: BASIC_GROUP_NAME,
        model: 'btd.member.monthly',
        orderby: 'month',
        groupby: 'month, group_code, group_name',
        timestamp: 'month',
        fields: [
            {col: 'month', as: 'month', label: 'Tháng'},
            {col: 'group_code', as: 'group_code', label: 'Nhóm code'},
            {col: 'group_name', as: 'group_name', label: 'Nhóm'},
            {col: 'member_count', as: 'member_count', label: 'Số thành viên', func: 'sum'},
        ],
        joins: [],
        domains: groupDomains,
        group_label: GROUP_LABEL,
        display_index: 2,
        read_options: {},
        roles: [],
        description: 'Phân bổ thành viên BTNET theo nhóm chính (KA/SILON/SHOP/CANHAN) theo tháng.',
    });

    const BASIC_GEO_NAME = 'BTNET - Vị trí thành viên';
    const geoId = await upsertBasic(Basic, BASIC_GEO_NAME, {
        name: BASIC_GEO_NAME,
        model: 'btd.member.geo',
        orderby: 'customer',
        groupby: '',
        timestamp: '',
        fields: [
            {col: 'customer', as: 'customer', label: 'KH ID'},
            {col: 'customer_name', as: 'customer_name', label: 'Tên KH'},
            {col: 'group_name', as: 'group_name', label: 'Nhóm'},
            {col: 'lat', as: 'lat', label: 'Latitude'},
            {col: 'lng', as: 'lng', label: 'Longitude'},
            {col: 'province', as: 'province', label: 'Tỉnh'},
            {col: 'district', as: 'district', label: 'Huyện'},
        ],
        joins: [],
        domains: groupDomains,
        group_label: GROUP_LABEL,
        display_index: 3,
        read_options: {},
        roles: [],
        description: 'Vị trí địa lý thành viên BTNET (heatmap).',
    });

    const dashboardName = 'Báo cáo thành viên BTNET';
    const dashboardId = await upsertDashboard(Dashboard, dashboardName, {
        name: dashboardName,
        options: {
            code: DASHBOARD_CODE,
            btnet: true,
            filters: [
                {label: 'Chủ hàng', field: 'owner', relationship: {model: 'wh.storer'}, ops_type: 'model-select', display_field: 'name'},
                {label: 'Nhóm KH', field: 'group_id', ops: ['='], operator: '=', ops_type: 'model-select', relationship: {model: 'sale.customer.group'}, display_field: 'name'},
            ],
        },
    });

    if (!dashboardId || !growthId || !groupId){
        return;
    }

    await upsertVisual(Visual, dashboardId, 1, {
        name: 'Tăng trưởng thành viên theo tháng',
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
                {report: growthId, x: 'month', y: 'existing_members', label: 'Member cũ'},
                {report: growthId, x: 'month', y: 'new_members',      label: 'Member mới'},
            ],
        },
    });

    await upsertVisual(Visual, dashboardId, 2, {
        name: 'Phân bổ thành viên theo nhóm',
        dashboard: dashboardId,
        ordering: 2,
        size: 'col-md-6',
        type: 'chart-bar',
        options: {
            stack: true,
            show_percent: true,
            height: 360,
            columnWidth: '55%',
            timefill_unit: 'month',
            data: [
                {report: groupId, x: 'month', y: 'member_count', seri: 'group_name', label: 'Thành viên'},
            ],
        },
    });

    if (geoId) {
        await upsertVisual(Visual, dashboardId, 3, {
            name: 'Phân bổ thành viên theo địa bàn',
            dashboard: dashboardId,
            ordering: 3,
            size: 'col-md-6',
            type: 'chart-map',
            options: {
                height: 720,
                grid_row_span: 2,
                data: [{report: geoId}],
            },
        });
    }

    await seedLoyaltyDashboard(Basic, Dashboard, Visual);

    await require('./seed-group3')(db);

    await require('./seed-visits')(db);

    await require('./seed-customers')(db);

    await require('./seed-rfm')(db);
};

// ─── Loyalty Dashboard ────────────────────────────────────────────────────────

const LOYALTY_DASHBOARD_CODE = 'loyalty-dashboard';
const LOYALTY_GROUP_LABEL = 'Loyalty';

async function seedLoyaltyDashboard(Basic, Dashboard, Visual) {
    // ── rp_basic records ─────────────────────────────────────────────────────

    const kpiOutstandingId = await upsertBasic(Basic, 'Loyalty KPI - Điểm outstanding', {
        name: 'Loyalty KPI - Điểm outstanding',
        model: 'loyalty.kpi',
        orderby: '',
        groupby: '',
        timestamp: '',
        fields: [
            { col: 'owner',             as: 'owner',             label: 'Chủ hàng' },
            { col: 'point_type',        as: 'point_type',        label: 'Loại điểm' },
            { col: 'total_outstanding', as: 'total_outstanding', label: 'Điểm outstanding' },
        ],
        joins: [], domains: [['point_kind', '<>', 'rank']], group_label: LOYALTY_GROUP_LABEL,
        display_index: 10, read_options: {}, roles: [],
        description: 'Tổng điểm outstanding (earned - spent) theo chủ hàng & loại điểm.',
    });

    const kpiEarnedId = await upsertBasic(Basic, 'Loyalty KPI - Tổng tích', {
        name: 'Loyalty KPI - Tổng tích',
        model: 'loyalty.kpi',
        orderby: '', groupby: '', timestamp: '',
        fields: [
            { col: 'owner',        as: 'owner',        label: 'Chủ hàng' },
            { col: 'point_type',   as: 'point_type',   label: 'Loại điểm' },
            { col: 'total_earned', as: 'total_earned', label: 'Tổng tích lũy' },
        ],
        joins: [], domains: [['point_kind', '<>', 'rank']], group_label: LOYALTY_GROUP_LABEL,
        display_index: 11, read_options: {}, roles: [],
        description: 'Tổng điểm đã tích lũy.',
    });

    const kpiSpentId = await upsertBasic(Basic, 'Loyalty KPI - Tổng tiêu', {
        name: 'Loyalty KPI - Tổng tiêu',
        model: 'loyalty.kpi',
        orderby: '', groupby: '', timestamp: '',
        fields: [
            { col: 'owner',       as: 'owner',       label: 'Chủ hàng' },
            { col: 'point_type',  as: 'point_type',  label: 'Loại điểm' },
            { col: 'total_spent', as: 'total_spent', label: 'Tổng đã tiêu' },
        ],
        joins: [], domains: [['point_kind', '<>', 'rank']], group_label: LOYALTY_GROUP_LABEL,
        display_index: 12, read_options: {}, roles: [],
        description: 'Tổng điểm đã tiêu.',
    });

    const kpiUsageId = await upsertBasic(Basic, 'Loyalty KPI - Tỷ lệ sử dụng', {
        name: 'Loyalty KPI - Tỷ lệ sử dụng',
        model: 'loyalty.kpi',
        orderby: '', groupby: '', timestamp: '',
        fields: [
            { col: 'owner',      as: 'owner',      label: 'Chủ hàng' },
            { col: 'point_type', as: 'point_type', label: 'Loại điểm' },
            { col: 'usage_rate', as: 'usage_rate', label: 'Tỷ lệ sử dụng (%)' },
        ],
        joins: [], domains: [['point_kind', '<>', 'rank']], group_label: LOYALTY_GROUP_LABEL,
        display_index: 13, read_options: {}, roles: [],
        description: 'Tỷ lệ điểm đã tiêu / tổng tích lũy (%).',
    });

    const kpiLiabilityId = await upsertBasic(Basic, 'Loyalty KPI - Liability', {
        name: 'Loyalty KPI - Liability',
        model: 'loyalty.kpi',
        orderby: '', groupby: '', timestamp: '',
        fields: [
            { col: 'owner',         as: 'owner',         label: 'Chủ hàng' },
            { col: 'point_type',    as: 'point_type',    label: 'Loại điểm' },
            { col: 'liability_vnd', as: 'liability_vnd', label: 'Liability (VNĐ)' },
        ],
        joins: [], domains: [['point_kind', '<>', 'rank']], group_label: LOYALTY_GROUP_LABEL,
        display_index: 14, read_options: {}, roles: [],
        description: 'Giá trị quy đổi VNĐ của điểm outstanding.',
    });

    const pointMonthlyId = await upsertBasic(Basic, 'Loyalty - Điểm theo nhóm KH', {
        name: 'Loyalty - Điểm theo nhóm KH',
        model: 'loyalty.point.monthly',
        orderby: 'month',
        groupby: 'month, owner, point_type, group_code, group_name',
        timestamp: 'month',
        fields: [
            { col: 'month',         as: 'month',         label: 'Tháng' },
            { col: 'owner',         as: 'owner',         label: 'Chủ hàng' },
            { col: 'point_type',    as: 'point_type',    label: 'Loại điểm' },
            { col: 'group_code',    as: 'group_code',    label: 'Mã nhóm' },
            { col: 'group_name',    as: 'group_name',    label: 'Nhóm KH' },
            { col: 'points_earned', as: 'points_earned', label: 'Điểm tích lũy', func: 'sum' },
        ],
        joins: [], domains: [['point_kind', '<>', 'rank']], group_label: LOYALTY_GROUP_LABEL,
        display_index: 15, read_options: {}, roles: [],
        description: 'Điểm tích lũy theo tháng và nhóm khách hàng.',
    });

    const tierSnapshotId = await upsertBasic(Basic, 'Loyalty - Phân hạng theo nhóm', {
        name: 'Loyalty - Phân hạng theo nhóm',
        model: 'loyalty.tier.snapshot',
        orderby: 'group_name, tier_ordering',
        groupby: 'owner, point_type, group_code, group_name, tier_name, tier_ordering',
        timestamp: '',
        fields: [
            { col: 'owner',        as: 'owner',        label: 'Chủ hàng' },
            { col: 'point_type',   as: 'point_type',   label: 'Loại điểm' },
            { col: 'group_code',   as: 'group_code',   label: 'Mã nhóm' },
            { col: 'group_name',   as: 'group_name',   label: 'Nhóm KH' },
            { col: 'tier_name',    as: 'tier_name',    label: 'Hạng' },
            { col: 'tier_ordering',as: 'tier_ordering',label: 'Thứ tự hạng' },
            { col: 'member_count', as: 'member_count', label: 'Số thành viên', func: 'sum' },
        ],
        joins: [], domains: [['point_kind', '=', 'rank']], group_label: LOYALTY_GROUP_LABEL,
        display_index: 16, read_options: {}, roles: [],
        description: 'Phân bổ hạng thành viên hiện tại theo nhóm KH.',
    });

    const pointBalanceMonthlyId = await upsertBasic(Basic, 'Loyalty - Số dư điểm theo nhóm KH', {
        name: 'Loyalty - Số dư điểm theo nhóm KH',
        model: 'loyalty.point.balance.monthly',
        orderby: 'month',
        groupby: 'month, owner, point_type, group_code, group_name',
        timestamp: 'month',
        fields: [
            { col: 'month',      as: 'month',      label: 'Tháng' },
            { col: 'owner',      as: 'owner',      label: 'Chủ hàng' },
            { col: 'point_type', as: 'point_type', label: 'Loại điểm' },
            { col: 'group_code', as: 'group_code', label: 'Mã nhóm' },
            { col: 'group_name', as: 'group_name', label: 'Nhóm KH' },
            { col: 'balance',    as: 'balance',    label: 'Số dư điểm', func: 'sum' },
        ],
        joins: [], domains: [], group_label: LOYALTY_GROUP_LABEL,
        display_index: 18, read_options: {}, roles: [],
        description: 'Số dư điểm tích lũy đến cuối mỗi tháng, chia theo nhóm khách hàng.',
    });

    const tierHistoryMonthlyId = await upsertBasic(Basic, 'Loyalty - Biến động hạng', {
        name: 'Loyalty - Biến động hạng',
        model: 'loyalty.tier.history.monthly',
        orderby: 'month',
        groupby: 'month, owner, point_type',
        timestamp: 'month',
        fields: [
            { col: 'month',      as: 'month',      label: 'Tháng' },
            { col: 'owner',      as: 'owner',       label: 'Chủ hàng' },
            { col: 'point_type', as: 'point_type',  label: 'Loại điểm' },
            { col: 'upgraded',   as: 'upgraded',    label: 'Lên hạng',    func: 'sum' },
            { col: 'downgraded', as: 'downgraded',  label: 'Xuống hạng',  func: 'sum' },
            { col: 'unchanged',  as: 'unchanged',   label: 'Đứng yên',    func: 'sum' },
            { col: 'net_growth', as: 'net_growth',  label: 'Net Growth',  func: 'sum' },
        ],
        joins: [], domains: [], group_label: LOYALTY_GROUP_LABEL,
        display_index: 17, read_options: {}, roles: [],
        description: 'Biến động hạng thành viên theo tháng: lên hạng, xuống hạng, đứng yên, net growth.',
    });

    // ── rp_dashboard ─────────────────────────────────────────────────────────

    const loyaltyDashboardId = await upsertDashboard(Dashboard, 'Loyalty Dashboard', {
        name: 'Loyalty Dashboard',
        options: {
            code: LOYALTY_DASHBOARD_CODE,
            btnet: true,
            filters: [
                {
                    label: 'Chủ hàng', field: 'owner',
                    relationship: { model: 'wh.storer' },
                    ops_type: 'model-select', display_field: 'name',
                },
                {
                    label: 'Nhóm KH', field: 'group_code', ops: ['='], operator: '=',
                    ops_type: 'model-select', relationship: { model: 'sale.customer.group' },
                    display_field: 'name', value_key: 'code',
                },
            ],
        },
    });

    if (!loyaltyDashboardId) return;

    // ── rp_visual — KPI cards (ordering 1–5) ─────────────────────────────────
    await upsertVisual(Visual, loyaltyDashboardId, 1, {
        name: 'Tổng tích',
        dashboard: loyaltyDashboardId,
        ordering: 1,
        size: 'col-md-3',
        type: 'chart-number',
        options: {
            data: [{ report: kpiEarnedId, y: 'total_earned' }],
            height: 100,
        },
    });

    await upsertVisual(Visual, loyaltyDashboardId, 2, {
        name: 'Tổng tiêu',
        dashboard: loyaltyDashboardId,
        ordering: 2,
        size: 'col-md-3',
        type: 'chart-number',
        options: {
            data: [{ report: kpiSpentId, y: 'total_spent' }],
            height: 100,
        },
    });

    await upsertVisual(Visual, loyaltyDashboardId, 3, {
        name: 'Tỷ lệ sử dụng',
        dashboard: loyaltyDashboardId,
        ordering: 3,
        size: 'col-md-2',
        type: 'chart-number',
        options: {
            data: [{ report: kpiUsageId, y: 'usage_rate' }],
            height: 100,
        },
    });
    await upsertVisual(Visual, loyaltyDashboardId, 4, {
        name: 'Điểm chưa tiêu',
        dashboard: loyaltyDashboardId,
        ordering: 4,
        size: 'col-md-2',
        type: 'chart-number',
        options: {
            data: [{ report: kpiOutstandingId, y: 'total_outstanding', growth: false }],
            icon: 'flaticon-diamond',
            height: 100,
        },
    });

    await upsertVisual(Visual, loyaltyDashboardId, 5, {
        name: 'Giá trị điểm chưa tiêu',
        dashboard: loyaltyDashboardId,
        ordering: 5,
        size: 'col-md-2',
        type: 'chart-number',
        options: {
            data: [{ report: kpiLiabilityId, y: 'liability_vnd', growth: false }],
            icon: 'flaticon-coins',
            height: 100,
        },
    });
    // ── rp_visual — Charts (ordering 6–8) ────────────────────────────────────

    await upsertVisual(Visual, loyaltyDashboardId, 6, {
        name: 'Chart 4: Điểm tích lũy theo nhóm KH',
        dashboard: loyaltyDashboardId,
        ordering: 6,
        size: 'col-md-6',
        type: 'chart-bar',
        options: {
            stack: true,
            height: 360,
            columnWidth: '55%',
            timefill_unit: 'month',
            data: [
                { report: pointMonthlyId, x: 'month', y: 'points_earned', seri: 'group_name', label: 'Điểm tích lũy' },
            ],
        },
    });

    await upsertVisual(Visual, loyaltyDashboardId, 7, {
        name: 'Chart 5: Phân hạng thành viên theo nhóm',
        dashboard: loyaltyDashboardId,
        ordering: 7,
        size: 'col-md-6',
        type: 'chart-bar',
        options: {
            stack: true,
            show_percent: true,
            height: 360,
            columnWidth: '55%',
            data: [
                { report: tierSnapshotId, x: 'group_name', y: 'member_count', seri: 'tier_name', label: 'Thành viên' },
            ],
        },
    });

    await upsertVisual(Visual, loyaltyDashboardId, 8, {
        name: 'Chart 7: Số dư điểm theo nhóm KH',
        dashboard: loyaltyDashboardId,
        ordering: 8,
        size: 'col-md-6',
        type: 'chart-bar',
        options: {
            stack: true,
            height: 360,
            columnWidth: '55%',
            timefill_unit: 'month',
            data: [
                { report: pointBalanceMonthlyId, x: 'month', y: 'balance', seri: 'group_name', label: 'Số dư điểm' },
            ],
        },
    });

    await upsertVisual(Visual, loyaltyDashboardId, 9, {
        name: 'Chart 6: Biến động hạng thành viên',
        dashboard: loyaltyDashboardId,
        ordering: 9,
        size: 'col-md-6',
        type: 'chart-bar',
        options: {
            stack: true,
            height: 360,
            columnWidth: '55%',
            timefill_unit: 'month',
            data: [
                { report: tierHistoryMonthlyId, x: 'month', y: 'upgraded',   label: 'Lên hạng' },
                { report: tierHistoryMonthlyId, x: 'month', y: 'downgraded', label: 'Xuống hạng' },
                { report: tierHistoryMonthlyId, x: 'month', y: 'unchanged',  label: 'Đứng yên' },
                { report: tierHistoryMonthlyId, x: 'month', y: 'net_growth', label: 'Net Growth', type: 'line' },
            ],
        },
    });

    
}
