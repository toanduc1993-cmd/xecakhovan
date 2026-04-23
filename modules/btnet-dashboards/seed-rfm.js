/**
 * Idempotent seed dashboard "BTNET: Phân tích RFM".
 *
 * Nguồn: view btd.rfm.customer (1 row/KH BTNET với R/F/M + segment).
 *
 * Overview layout:
 *   Row 1 — 5 KPI card: Tổng khách, LTV, AVG R, AVG F, AVG M
 *   Row 2 — Treemap phân khúc (tỷ trọng) + Scatter R × M (sample)
 *   Row 3 — Table breakdown theo segment
 */

const DASHBOARD_CODE = 'btnet-rfm';
const DASHBOARD_NAME = 'BTNET: Phân tích RFM';
const GROUP_LABEL = 'BTNET - RFM';

const BASIC_KPI_NAME = 'BTNET-RFM - KPI tổng quan';
const BASIC_SEGMENT_NAME = 'BTNET-RFM - Phân khúc (segment)';
const BASIC_SCATTER_NAME = 'BTNET-RFM - Scatter R × M';
const BASIC_SEGMENT_TABLE_NAME = 'BTNET-RFM - Bảng breakdown segment';
const BASIC_RF_BUBBLE_NAME = 'BTNET-RFM - Bubble R × F × Segment';
const BASIC_AVG_R_NAME = 'BTNET-RFM - Avg Recency theo R Score';
const BASIC_AVG_F_NAME = 'BTNET-RFM - Avg Frequency theo F Score';
const BASIC_AVG_M_NAME = 'BTNET-RFM - Avg Monetary theo M Score';
const BASIC_SEGMENT_REVENUE_NAME = 'BTNET-RFM - Doanh thu theo phân khúc';
const BASIC_SEGMENT_BUBBLE_NAME = 'BTNET-RFM - Segment Bubble (revenue)';
const BASIC_FM_HEATMAP_NAME = 'BTNET-RFM - Heatmap F × M';
const BASIC_RECENCY_BUCKET_NAME = 'BTNET-RFM - Recency buckets';
const BASIC_FREQ_BUCKET_NAME = 'BTNET-RFM - Frequency buckets';
const BASIC_MONETARY_BUCKET_NAME = 'BTNET-RFM - Monetary buckets';
const BASIC_MIG_KPI_NAME = 'BTNET-RFM - KPI dịch chuyển (latest)';
const BASIC_MONTHLY_SEGMENT_NAME = 'BTNET-RFM - Phân khúc theo tháng';
const BASIC_MIGRATION_MATRIX_NAME = 'BTNET-RFM - Ma trận dịch chuyển';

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

const SEGMENT_TABLE_SCRIPT = `
const total_customers = rows.reduce((s, r) => s + (Number(r.customer_count) || 0), 0);
const order = { vip: 1, potential: 2, new: 3, at_risk: 4 };
rows.sort((a, b) => (order[a.segment_code] || 99) - (order[b.segment_code] || 99));
for (const r of rows) {
    r.customer_count = Number(r.customer_count) || 0;
    r.total_revenue  = Number(r.total_revenue)  || 0;
    r.avg_r          = Number(r.avg_r)          || 0;
    r.avg_f          = Number(r.avg_f)          || 0;
    r.avg_m          = Number(r.avg_m)          || 0;
    r.pct = total_customers > 0 ? +(r.customer_count / total_customers * 100).toFixed(1) : 0;
}
`.trim();

module.exports = async function seedRfm(db) {
    const adminCtx = { user: { admin: true, roles: [], username: 'btnet-dashboards-seed-rfm' } };
    const Basic = db.getModel('rp.basic', adminCtx);
    const Dashboard = db.getModel('rp.dashboard', adminCtx);
    const Visual = db.getModel('rp.visual', adminCtx);

    // ── rp.basic ─────────────────────────────────────────────────────────────

    const kpiId = await upsertBasic(Basic, BASIC_KPI_NAME, {
        name: BASIC_KPI_NAME,
        model: 'btd.rfm.customer',
        orderby: 'total_customers,desc',
        groupby: '',
        timestamp: '',
        fields: [
            { col: 'customer',     as: 'total_customers', func: 'count_distinct', label: 'Tổng khách (scored)' },
            { col: 'monetary',     as: 'total_ltv',       func: 'sum',            label: 'Tổng giá trị (LTV)' },
            { col: 'recency_days', as: 'avg_r',           func: 'avg',            label: 'R - TB ngày mua lại' },
            { col: 'frequency',    as: 'avg_f',           func: 'avg',            label: 'F - TB số đơn' },
            { col: 'monetary',     as: 'avg_m',           func: 'avg',            label: 'M - TB tiền/user' },
        ],
        joins: [],
        domains: [],
        group_label: GROUP_LABEL,
        display_index: 1,
        read_options: {},
        roles: [],
        description: 'KPI tổng quan RFM — count/sum/avg toàn bộ KH BTNET đã có order.',
    });

    const segmentId = await upsertBasic(Basic, BASIC_SEGMENT_NAME, {
        name: BASIC_SEGMENT_NAME,
        model: 'btd.rfm.customer',
        orderby: 'segment_order, asc',
        groupby: 'segment_code, segment_name, segment_order',
        timestamp: '',
        fields: [
            { col: 'segment_code',  as: 'segment_code',  label: 'Mã phân khúc' },
            { col: 'segment_name',  as: 'segment_name',  label: 'Phân khúc' },
            { col: 'segment_order', as: 'segment_order', label: 'Thứ tự' },
            { col: 'customer',      as: 'customer_count', func: 'count_distinct', label: 'Số KH' },
        ],
        joins: [],
        domains: [],
        group_label: GROUP_LABEL,
        display_index: 2,
        read_options: {},
        roles: [],
        description: 'Phân khúc — số KH theo segment, dùng cho treemap.',
    });

    const scatterId = await upsertBasic(Basic, BASIC_SCATTER_NAME, {
        name: BASIC_SCATTER_NAME,
        model: 'btd.rfm.customer',
        orderby: 'recency_days, asc',
        groupby: '',
        timestamp: '',
        fields: [
            { col: 'customer',     as: 'customer',     label: 'Customer ID' },
            { col: 'recency_days', as: 'recency_days', label: 'Recency (ngày)' },
            { col: 'monetary',     as: 'monetary',     label: 'Doanh thu' },
            { col: 'segment_name', as: 'segment_name', label: 'Phân khúc' },
        ],
        joins: [],
        domains: [],
        group_label: GROUP_LABEL,
        display_index: 3,
        read_options: { limit: 500 },
        roles: [],
        description: 'Scatter data — sample 500 KH (R × M), seri theo segment_name.',
    });

    const segmentTableId = await upsertBasic(Basic, BASIC_SEGMENT_TABLE_NAME, {
        name: BASIC_SEGMENT_TABLE_NAME,
        model: 'btd.rfm.customer',
        orderby: 'segment_order, asc',
        groupby: 'segment_code, segment_name, segment_order',
        timestamp: '',
        fields: [
            { col: 'segment_code',  as: 'segment_code',   label: 'Mã' },
            { col: 'segment_name',  as: 'segment_name',   label: 'PHÂN KHÚC RFM' },
            { col: 'segment_order', as: 'segment_order',  label: 'Thứ tự' },
            { col: 'customer',      as: 'customer_count', func: 'count_distinct', label: 'SỐ KHÁCH' },
            { col: 'monetary',      as: 'total_revenue',  func: 'sum',            label: 'TỔNG DOANH THU' },
            { col: 'recency_days',  as: 'avg_r',          func: 'avg',            label: 'AVG R (NGÀY)' },
            { col: 'frequency',     as: 'avg_f',          func: 'avg',            label: 'AVG F (ĐƠN)' },
            { col: 'monetary',      as: 'avg_m',          func: 'avg',            label: 'AVG M (TIỀN)' },
            { col: 'customer',      as: 'pct',            computed: true,         label: 'SỐ PHẦN TRĂM' },
        ],
        joins: [],
        domains: [],
        group_label: GROUP_LABEL,
        display_index: 4,
        read_options: {},
        roles: [],
        script: SEGMENT_TABLE_SCRIPT,
        description: 'Bảng breakdown theo segment — count + SUM DT + AVG R/F/M. % tính client-side.',
    });

    // ── Tab Analysis: basics ────────────────────────────────────────────────

    // Bubble: 1 row/(r,f) bucket, volume = tổng customers, segment = dominant segment.
    // Aggregate server-side theo (r, f, segment), client-side group lại và chọn dominant.
    const RF_BUBBLE_SCRIPT = `
const buckets = {};
for (const r of rows) {
    const k = r.r_score + '_' + r.f_score;
    if (!buckets[k]) buckets[k] = { r_score: Number(r.r_score), f_score: Number(r.f_score), volume: 0, segs: {} };
    const cnt = Number(r.cnt) || 0;
    buckets[k].volume += cnt;
    const s = r.segment_name || 'Khác';
    buckets[k].segs[s] = (buckets[k].segs[s] || 0) + cnt;
}
rows.length = 0;
for (const b of Object.values(buckets)) {
    let dom = null, max = -1;
    for (const s of Object.keys(b.segs)) {
        if (b.segs[s] > max) { max = b.segs[s]; dom = s; }
    }
    rows.push({ r_score: b.r_score, f_score: b.f_score, volume: b.volume, segment_name: dom });
}
`.trim();

    const rfBubbleId = await upsertBasic(Basic, BASIC_RF_BUBBLE_NAME, {
        name: BASIC_RF_BUBBLE_NAME,
        model: 'btd.rfm.customer',
        orderby: 'r_score, desc',
        groupby: 'r_score, f_score, segment_code, segment_name',
        timestamp: '',
        fields: [
            { col: 'r_score',      as: 'r_score',      label: 'R Score' },
            { col: 'f_score',      as: 'f_score',      label: 'F Score' },
            { col: 'segment_code', as: 'segment_code', label: 'Segment code' },
            { col: 'segment_name', as: 'segment_name', label: 'Segment' },
            { col: 'customer',     as: 'cnt',          func: 'count_distinct', label: 'Số KH' },
            { col: 'customer',     as: 'volume',       computed: true,         label: 'Volume (client-agg)' },
        ],
        joins: [],
        domains: [],
        group_label: GROUP_LABEL,
        display_index: 5,
        read_options: {},
        roles: [],
        script: RF_BUBBLE_SCRIPT,
        description: 'Bubble (R_score × F_score × volume) — aggregate + pick dominant segment client-side.',
    });

    // Avg R by R score
    const avgRId = await upsertBasic(Basic, BASIC_AVG_R_NAME, {
        name: BASIC_AVG_R_NAME,
        model: 'btd.rfm.customer',
        orderby: 'r_score, asc',
        groupby: 'r_score',
        timestamp: '',
        fields: [
            { col: 'r_score',      as: 'r_score',    label: 'R Score' },
            { col: 'recency_days', as: 'avg_value',  func: 'avg', label: 'Avg ngày mua lại' },
            { col: 'r_score',      as: 'bucket',     computed: true, label: 'Bucket' },
        ],
        joins: [],
        domains: [],
        group_label: GROUP_LABEL,
        display_index: 6,
        read_options: {},
        roles: [],
        script: `for (const r of rows) { r.bucket = 'R=' + r.r_score; r.avg_value = Math.round(Number(r.avg_value) || 0); }`,
        description: 'Avg recency_days theo r_score (1-5). Label dạng "R=N".',
    });

    // Avg F by F score
    const avgFId = await upsertBasic(Basic, BASIC_AVG_F_NAME, {
        name: BASIC_AVG_F_NAME,
        model: 'btd.rfm.customer',
        orderby: 'f_score, asc',
        groupby: 'f_score',
        timestamp: '',
        fields: [
            { col: 'f_score',   as: 'f_score',   label: 'F Score' },
            { col: 'frequency', as: 'avg_value', func: 'avg', label: 'Avg số đơn' },
            { col: 'f_score',   as: 'bucket',    computed: true, label: 'Bucket' },
        ],
        joins: [],
        domains: [],
        group_label: GROUP_LABEL,
        display_index: 7,
        read_options: {},
        roles: [],
        script: `for (const r of rows) { r.bucket = 'F=' + r.f_score; r.avg_value = Math.round(Number(r.avg_value) || 0); }`,
        description: 'Avg frequency theo f_score (1-5). Label dạng "F=N".',
    });

    // Avg M by M score
    const avgMId = await upsertBasic(Basic, BASIC_AVG_M_NAME, {
        name: BASIC_AVG_M_NAME,
        model: 'btd.rfm.customer',
        orderby: 'm_score, asc',
        groupby: 'm_score',
        timestamp: '',
        fields: [
            { col: 'm_score',  as: 'm_score',   label: 'M Score' },
            { col: 'monetary', as: 'avg_value', func: 'avg', label: 'Avg giá trị' },
            { col: 'm_score',  as: 'bucket',    computed: true, label: 'Bucket' },
        ],
        joins: [],
        domains: [],
        group_label: GROUP_LABEL,
        display_index: 8,
        read_options: {},
        roles: [],
        script: `for (const r of rows) { r.bucket = 'M=' + r.m_score; r.avg_value = Number(r.avg_value) || 0; }`,
        description: 'Avg monetary theo m_score (1-5). Label dạng "M=N".',
    });

    // ── Tab Details: basics ────────────────────────────────────────────────

    // Segment bubble: 1 bubble / segment, volume = revenue, grid 2×2 synthetic coords.
    const segmentBubbleId = await upsertBasic(Basic, BASIC_SEGMENT_BUBBLE_NAME, {
        name: BASIC_SEGMENT_BUBBLE_NAME,
        model: 'btd.rfm.customer',
        orderby: 'segment_order, asc',
        groupby: 'segment_code, segment_name, segment_order',
        timestamp: '',
        fields: [
            { col: 'segment_code',  as: 'segment_code',  label: 'Segment code' },
            { col: 'segment_name',  as: 'segment_name',  label: 'Segment' },
            { col: 'segment_order', as: 'segment_order', label: 'Thứ tự' },
            { col: 'customer',      as: 'cnt',           func: 'count_distinct', label: 'Số KH' },
            { col: 'monetary',      as: 'revenue',       func: 'sum', label: 'Doanh thu' },
            { col: 'segment_order', as: 'x',             computed: true, label: 'X' },
            { col: 'segment_order', as: 'y',             computed: true, label: 'Y' },
        ],
        joins: [],
        domains: [],
        group_label: GROUP_LABEL,
        display_index: 10,
        read_options: {},
        roles: [],
        script: `
const layout = { vip: [2, 2], potential: [1, 2], new: [2, 1], at_risk: [1, 1] };
for (const r of rows) {
    const p = layout[r.segment_code] || [1, 1];
    r.x = p[0]; r.y = p[1];
    r.revenue = Number(r.revenue) || 0;
}
`.trim(),
        description: 'Bubble per segment — volume=revenue. X/Y synthetic 2×2 grid để tách bubble (không dùng raw coords).',
    });

    // Heatmap F × M — fetch all customers, script bucket client-side.
    const FM_HEATMAP_SCRIPT = `
const getF = f => f <= 1 ? '0-1 đơn' : f <= 3 ? '2-3 đơn' : '4+ đơn';
const getM = m => m < 3e6 ? '< 3 Triệu₫' : m <= 1e7 ? '3 - 10 Triệu₫' : '> 10 Triệu₫';
const fs = ['0-1 đơn', '2-3 đơn', '4+ đơn'];
const ms = ['> 10 Triệu₫', '3 - 10 Triệu₫', '< 3 Triệu₫'];
const cells = {};
for (const r of rows) {
    const fk = getF(Number(r.frequency) || 0);
    const mk = getM(Number(r.monetary) || 0);
    const k = fk + '|' + mk;
    cells[k] = (cells[k] || 0) + 1;
}
rows.length = 0;
for (const fk of fs) for (const mk of ms) {
    rows.push({ f_bucket: fk, m_bucket: mk, cnt: cells[fk + '|' + mk] || 0 });
}
`.trim();

    const fmHeatmapId = await upsertBasic(Basic, BASIC_FM_HEATMAP_NAME, {
        name: BASIC_FM_HEATMAP_NAME,
        model: 'btd.rfm.customer',
        orderby: '',
        groupby: '',
        timestamp: '',
        fields: [
            { col: 'customer',  as: 'customer',  label: 'KH' },
            { col: 'frequency', as: 'frequency', label: 'F' },
            { col: 'monetary',  as: 'monetary',  label: 'M' },
            { col: 'customer',  as: 'f_bucket',  computed: true, label: 'F bucket' },
            { col: 'customer',  as: 'm_bucket',  computed: true, label: 'M bucket' },
            { col: 'customer',  as: 'cnt',       computed: true, label: 'Count' },
        ],
        joins: [],
        domains: [],
        group_label: GROUP_LABEL,
        display_index: 11,
        read_options: { limit: 10000 },
        roles: [],
        script: FM_HEATMAP_SCRIPT,
        description: 'Heatmap F × M: 3 buckets F (0-1, 2-3, 4+) × 3 buckets M (<3M, 3-10M, >10M). Fetch all + bucket script.',
    });

    // Recency buckets (≤7, 8-30, >30)
    const recencyBucketId = await upsertBasic(Basic, BASIC_RECENCY_BUCKET_NAME, {
        name: BASIC_RECENCY_BUCKET_NAME,
        model: 'btd.rfm.customer',
        orderby: '',
        groupby: '',
        timestamp: '',
        fields: [
            { col: 'customer',     as: 'customer',     label: 'KH' },
            { col: 'recency_days', as: 'recency_days', label: 'R' },
            { col: 'customer',     as: 'bucket',       computed: true, label: 'Bucket' },
            { col: 'customer',     as: 'cnt',          computed: true, label: 'Count' },
        ],
        joins: [],
        domains: [],
        group_label: GROUP_LABEL,
        display_index: 12,
        read_options: { limit: 10000 },
        roles: [],
        script: `
const keys = ['≤7', '8-30', '>30'];
const b = {'≤7': 0, '8-30': 0, '>30': 0};
for (const r of rows) {
    const d = Number(r.recency_days) || 0;
    if (d <= 7) b['≤7']++;
    else if (d <= 30) b['8-30']++;
    else b['>30']++;
}
rows.length = 0;
for (const k of keys) rows.push({ bucket: k, cnt: b[k] });
`.trim(),
        description: 'Recency buckets: ≤7 ngày, 8-30 ngày, >30 ngày.',
    });

    const freqBucketId = await upsertBasic(Basic, BASIC_FREQ_BUCKET_NAME, {
        name: BASIC_FREQ_BUCKET_NAME,
        model: 'btd.rfm.customer',
        orderby: '',
        groupby: '',
        timestamp: '',
        fields: [
            { col: 'customer',  as: 'customer',  label: 'KH' },
            { col: 'frequency', as: 'frequency', label: 'F' },
            { col: 'customer',  as: 'bucket',    computed: true, label: 'Bucket' },
            { col: 'customer',  as: 'cnt',       computed: true, label: 'Count' },
        ],
        joins: [],
        domains: [],
        group_label: GROUP_LABEL,
        display_index: 13,
        read_options: { limit: 10000 },
        roles: [],
        script: `
const keys = ['0-1', '2-3', '4+'];
const b = {'0-1': 0, '2-3': 0, '4+': 0};
for (const r of rows) {
    const f = Number(r.frequency) || 0;
    if (f <= 1) b['0-1']++;
    else if (f <= 3) b['2-3']++;
    else b['4+']++;
}
rows.length = 0;
for (const k of keys) rows.push({ bucket: k, cnt: b[k] });
`.trim(),
        description: 'Frequency buckets: 0-1, 2-3, 4+ đơn.',
    });

    const monetaryBucketId = await upsertBasic(Basic, BASIC_MONETARY_BUCKET_NAME, {
        name: BASIC_MONETARY_BUCKET_NAME,
        model: 'btd.rfm.customer',
        orderby: '',
        groupby: '',
        timestamp: '',
        fields: [
            { col: 'customer', as: 'customer', label: 'KH' },
            { col: 'monetary', as: 'monetary', label: 'M' },
            { col: 'customer', as: 'bucket',   computed: true, label: 'Bucket' },
            { col: 'customer', as: 'cnt',      computed: true, label: 'Count' },
        ],
        joins: [],
        domains: [],
        group_label: GROUP_LABEL,
        display_index: 14,
        read_options: { limit: 10000 },
        roles: [],
        script: `
const keys = ['<3M', '3-10M', '>10M'];
const b = {'<3M': 0, '3-10M': 0, '>10M': 0};
for (const r of rows) {
    const m = Number(r.monetary) || 0;
    if (m < 3e6) b['<3M']++;
    else if (m <= 1e7) b['3-10M']++;
    else b['>10M']++;
}
rows.length = 0;
for (const k of keys) rows.push({ bucket: k, cnt: b[k] });
`.trim(),
        description: 'Monetary buckets: <3M, 3-10M, >10M VND.',
    });

    // Revenue by segment (horizontal bar)
    const segmentRevenueId = await upsertBasic(Basic, BASIC_SEGMENT_REVENUE_NAME, {
        name: BASIC_SEGMENT_REVENUE_NAME,
        model: 'btd.rfm.customer',
        orderby: 'revenue, desc',
        groupby: 'segment_code, segment_name, segment_order',
        timestamp: '',
        fields: [
            { col: 'segment_code',  as: 'segment_code', label: 'Segment code' },
            { col: 'segment_name',  as: 'segment_name', label: 'Phân khúc' },
            { col: 'segment_order', as: 'segment_order',label: 'Thứ tự' },
            { col: 'monetary',      as: 'revenue',      func: 'sum', label: 'Doanh thu' },
        ],
        joins: [],
        domains: [],
        group_label: GROUP_LABEL,
        display_index: 9,
        read_options: {},
        roles: [],
        description: 'Doanh thu tổng theo segment — sắp xếp giảm dần. Horizontal bar chart.',
    });

    // ── Tab Dịch chuyển: basics ────────────────────────────────────────────

    // KPI dịch chuyển kỳ mới nhất: Upgraded / Retained / Downgraded.
    // Script detect latest month, SUM customer_count theo movement.
    const MIG_KPI_SCRIPT = `
let latest = null;
for (const r of rows) {
    const m = String(r.month || '').slice(0, 10);
    if (!latest || m > latest) latest = m;
}
const totals = { upgraded: 0, retained: 0, downgraded: 0 };
for (const r of rows) {
    if (String(r.month || '').slice(0, 10) !== latest) continue;
    totals[r.movement] = (totals[r.movement] || 0) + (Number(r.customer_count) || 0);
}
rows.length = 0;
rows.push({
    upgraded: totals.upgraded,
    retained: totals.retained,
    downgraded: totals.downgraded,
    latest_month: latest,
});
`.trim();

    const migKpiId = await upsertBasic(Basic, BASIC_MIG_KPI_NAME, {
        name: BASIC_MIG_KPI_NAME,
        model: 'btd.rfm.migration',
        orderby: 'month, desc',
        groupby: 'month, movement',
        timestamp: '',
        fields: [
            { col: 'month',          as: 'month',          label: 'Tháng' },
            { col: 'movement',       as: 'movement',       label: 'Movement' },
            { col: 'customer_count', as: 'customer_count', func: 'sum', label: 'Số KH' },
            { col: 'customer_count', as: 'upgraded',       computed: true, label: 'Upgraded' },
            { col: 'customer_count', as: 'retained',       computed: true, label: 'Retained' },
            { col: 'customer_count', as: 'downgraded',     computed: true, label: 'Downgraded' },
            { col: 'month',          as: 'latest_month',   computed: true, label: 'Latest month' },
        ],
        joins: [],
        domains: [],
        group_label: GROUP_LABEL,
        display_index: 15,
        read_options: {},
        roles: [],
        script: MIG_KPI_SCRIPT,
        description: 'KPI dịch chuyển (latest month): Upgraded / Retained / Downgraded. Script detect latest + SUM.',
    });

    // Số KH theo segment × tháng — cho area chart.
    const monthlySegmentId = await upsertBasic(Basic, BASIC_MONTHLY_SEGMENT_NAME, {
        name: BASIC_MONTHLY_SEGMENT_NAME,
        model: 'btd.rfm.monthly',
        orderby: 'month, asc',
        groupby: 'month, segment_code, segment_name, segment_order',
        timestamp: 'month',
        fields: [
            { col: 'month',         as: 'month',          label: 'Tháng' },
            { col: 'segment_code',  as: 'segment_code',   label: 'Segment code' },
            { col: 'segment_name',  as: 'segment_name',   label: 'Phân khúc' },
            { col: 'segment_order', as: 'segment_order',  label: 'Thứ tự' },
            { col: 'customer',      as: 'customer_count', func: 'count_distinct', label: 'Số KH' },
        ],
        joins: [],
        domains: [],
        group_label: GROUP_LABEL,
        display_index: 16,
        read_options: {},
        roles: [],
        description: 'Số KH mỗi segment × tháng (12 tháng gần nhất) — dùng cho stacked area chart.',
    });

    // Migration matrix — kỳ mới nhất.
    // Trả full 4×4 (kể cả cell = 0) + totals row/col. Script bucket.
    const MIG_MATRIX_SCRIPT = `
let latest = null;
for (const r of rows) {
    const m = String(r.month || '').slice(0, 10);
    if (!latest || m > latest) latest = m;
}
const segs = [
    { code: 'vip',        name: 'Khách VIP', order: 1 },
    { code: 'potential',  name: 'Tiềm năng', order: 2 },
    { code: 'new',        name: 'Khách Mới', order: 3 },
    { code: 'at_risk',    name: 'Rủi ro',    order: 4 },
];
const cells = {};
let prevMonth = null;
for (const r of rows) {
    if (String(r.month || '').slice(0, 10) !== latest) continue;
    const pk = r.prev_segment_code, ck = r.curr_segment_code;
    const key = pk + '|' + ck;
    cells[key] = (cells[key] || 0) + (Number(r.customer_count) || 0);
    if (r.prev_month) prevMonth = String(r.prev_month).slice(0, 10);
}
rows.length = 0;
for (const prev of segs) {
    for (const curr of segs) {
        const v = cells[prev.code + '|' + curr.code] || 0;
        let movement = 'retained';
        if (curr.order < prev.order) movement = 'upgraded';
        else if (curr.order > prev.order) movement = 'downgraded';
        rows.push({
            prev_segment_code: prev.code,
            prev_segment_name: prev.name,
            prev_segment_order: prev.order,
            curr_segment_code: curr.code,
            curr_segment_name: curr.name,
            curr_segment_order: curr.order,
            customer_count: v,
            movement,
            latest_month: latest,
            prev_month: prevMonth,
        });
    }
}
`.trim();

    const migMatrixId = await upsertBasic(Basic, BASIC_MIGRATION_MATRIX_NAME, {
        name: BASIC_MIGRATION_MATRIX_NAME,
        model: 'btd.rfm.migration',
        orderby: 'month, desc',
        groupby: 'month, prev_month, prev_segment_code, prev_segment_name, prev_segment_order, curr_segment_code, curr_segment_name, curr_segment_order',
        timestamp: '',
        fields: [
            { col: 'month',              as: 'month',              label: 'Curr month' },
            { col: 'prev_month',         as: 'prev_month',         label: 'Prev month' },
            { col: 'prev_segment_code',  as: 'prev_segment_code',  label: 'Prev code' },
            { col: 'prev_segment_name',  as: 'prev_segment_name',  label: 'Prev' },
            { col: 'prev_segment_order', as: 'prev_segment_order', label: 'Prev order' },
            { col: 'curr_segment_code',  as: 'curr_segment_code',  label: 'Curr code' },
            { col: 'curr_segment_name',  as: 'curr_segment_name',  label: 'Curr' },
            { col: 'curr_segment_order', as: 'curr_segment_order', label: 'Curr order' },
            { col: 'customer_count',     as: 'customer_count',     func: 'sum', label: 'Số KH' },
            { col: 'customer_count',     as: 'movement',           computed: true, label: 'Movement' },
            { col: 'month',              as: 'latest_month',       computed: true, label: 'Latest month' },
        ],
        joins: [],
        domains: [],
        group_label: GROUP_LABEL,
        display_index: 17,
        read_options: {},
        roles: [],
        script: MIG_MATRIX_SCRIPT,
        description: 'Ma trận dịch chuyển kỳ mới nhất — full 4×4 grid (pad cell=0 nếu thiếu). Script detect latest month.',
    });

    // ── rp.dashboard ─────────────────────────────────────────────────────────

    const dashboardId = await upsertDashboard(Dashboard, DASHBOARD_NAME, {
        name: DASHBOARD_NAME,
        options: {
            code: DASHBOARD_CODE,
            btnet: true,
            filters: [],
            tabs: [
                { id: 'overview',  label: 'Overview' },
                { id: 'analysis',  label: 'Analysis' },
                { id: 'details',   label: 'Details' },
                { id: 'migration', label: 'Dịch chuyển RFM' },
            ],
        },
    });

    if (!dashboardId || !kpiId || !segmentId || !scatterId || !segmentTableId) return;

    // ── rp.visual — Row 1: 5 KPI card ────────────────────────────────────────

    await upsertVisual(Visual, dashboardId, 1, {
        name: 'Tổng Khách (Scored)',
        dashboard: dashboardId, ordering: 1, size: 'col-md',
        type: 'chart-kpi',
        options: {
            tab: '*', row: 1,
            data: [{ report: kpiId, y: 'total_customers', growth: false }],
            icon: 'flaticon-users', height: 90, hide_title: true,
        },
    });

    await upsertVisual(Visual, dashboardId, 2, {
        name: 'Tổng Giá Trị (LTV)',
        dashboard: dashboardId, ordering: 2, size: 'col-md',
        type: 'chart-kpi',
        options: {
            tab: '*', row: 1,
            data: [{ report: kpiId, y: 'total_ltv', growth: false }],
            subtext: 'đ',
            icon: 'flaticon-line-graph', height: 90, hide_title: true,
        },
    });

    await upsertVisual(Visual, dashboardId, 3, {
        name: 'R - T.B Ngày Mua Lại',
        dashboard: dashboardId, ordering: 3, size: 'col-md',
        type: 'chart-kpi',
        options: {
            tab: '*', row: 1,
            data: [{ report: kpiId, y: 'avg_r', growth: false }],
            icon: 'flaticon-clock-1', height: 90, hide_title: true,
        },
    });

    await upsertVisual(Visual, dashboardId, 4, {
        name: 'F - T.B Số đơn',
        dashboard: dashboardId, ordering: 4, size: 'col-md',
        type: 'chart-kpi',
        options: {
            tab: '*', row: 1,
            data: [{ report: kpiId, y: 'avg_f', growth: false }],
            icon: 'flaticon-cart', height: 90, hide_title: true,
        },
    });

    await upsertVisual(Visual, dashboardId, 5, {
        name: 'M - T.B Tiền/user',
        dashboard: dashboardId, ordering: 5, size: 'col-md',
        type: 'chart-kpi',
        options: {
            tab: '*', row: 1,
            data: [{ report: kpiId, y: 'avg_m', growth: false }],
            icon: 'flaticon-coins', height: 90, hide_title: true,
        },
    });

    // ── rp.visual — Row 2: Treemap + Scatter ─────────────────────────────────

    await upsertVisual(Visual, dashboardId, 6, {
        name: 'Bản đồ tỷ trọng Phân Khúc',
        dashboard: dashboardId, ordering: 6, size: 'col-md-5',
        type: 'chart-treemap',
        options: {
            tab: 'overview', row: 2,
            height: 400,
            data: [{ report: segmentId, x: 'segment_name', y: 'customer_count' }],
            cross_filter: { field: 'segment_name' },
        },
    });

    await upsertVisual(Visual, dashboardId, 7, {
        name: 'Phân bổ theo Recency (Ngày) & Doanh thu',
        dashboard: dashboardId, ordering: 7, size: 'col-md-7',
        type: 'chart-scatter',
        options: {
            tab: 'overview', row: 2,
            height: 400,
            sample: 500,
            xaxis: { title: 'Ngày từ lần cuối order ←Tốt • Kém→', reverse: false, suffix: ' ngày' },
            yaxis: { title: 'Doanh thu', format: 'money' },
            data: [{ report: scatterId, x: 'recency_days', y: 'monetary', seri: 'segment_name', label: 'Customers' }],
        },
    });

    // ── rp.visual — Row 3: Segment breakdown table ──────────────────────────

    await upsertVisual(Visual, dashboardId, 8, {
        name: 'Tóm tắt Nhóm (Breakdown)',
        dashboard: dashboardId, ordering: 8, size: 'col-md-12',
        type: 'chart-table',
        options: {
            tab: 'overview', row: 3,
            data: [{ report: segmentTableId }],
            columns: [
                { key: 'segment_name',   label: 'PHÂN KHÚC RFM' },
                { key: 'pct',            label: 'SỐ PHẦN TRĂM',   align: 'right', format: 'percent' },
                { key: 'customer_count', label: 'SỐ KHÁCH',       align: 'right', format: 'number' },
                { key: 'total_revenue',  label: 'TỔNG DOANH THU', align: 'right', format: 'short' },
                { key: 'avg_r',          label: 'AVG R (NGÀY)',   align: 'right', format: 'number' },
                { key: 'avg_f',          label: 'AVG F (ĐƠN)',    align: 'right', format: 'decimal' },
                { key: 'avg_m',          label: 'AVG M (TIỀN)',   align: 'right', format: 'short' },
            ],
            cross_filter: { field: 'segment_name', row_key: 'segment_name' },
        },
    });

    // ── Tab Analysis — visuals (ordering 9-13) ──────────────────────────────

    // 9. Bubble R × F × Segment (col-md-7, row 1 of analysis)
    await upsertVisual(Visual, dashboardId, 9, {
        name: 'R Score V/s F Score by Segment',
        dashboard: dashboardId, ordering: 9, size: 'col-md-7',
        type: 'chart-scatter',
        options: {
            tab: 'analysis', 
            row: 1,
            grid_row_span: 3,
            height: 440,
            show_labels: true,
            max_bubble_radius: 60,
            xaxis: { title: 'R Score', tickAmount: 4 },
            yaxis: { title: 'F Score', tickAmount: 4 },
            data: [{ report: rfBubbleId, x: 'r_score', y: 'f_score', z: 'volume', seri: 'segment_name' }],
        },
    });

    // 10-12. 3 horizontal bar charts (col-md-5 stacked dọc, row 1 của analysis)
    await upsertVisual(Visual, dashboardId, 10, {
        name: 'Avg. Ngày mua lại theo R Score',
        dashboard: dashboardId, ordering: 10, size: 'col-md-5',
        type: 'chart-bar',
        options: {
            tab: 'analysis', row: 1,
            horizontal: true,
            height: 140,
            barHeight: '55%',
            colors: ['#3b82f6'],
            data: [{ report: avgRId, x: 'bucket', y: 'avg_value', label: 'Avg ngày' }],
        },
    });

    await upsertVisual(Visual, dashboardId, 11, {
        name: 'Avg. Số đơn theo F Score',
        dashboard: dashboardId, ordering: 11, size: 'col-md-5',
        type: 'chart-bar',
        options: {
            tab: 'analysis', row: 2,
            horizontal: true,
            height: 140,
            barHeight: '55%',
            colors: ['#10b981'],
            data: [{ report: avgFId, x: 'bucket', y: 'avg_value', label: 'Avg đơn' }],
        },
    });

    await upsertVisual(Visual, dashboardId, 12, {
        name: 'Avg. Giá trị theo M Score',
        dashboard: dashboardId, ordering: 12, size: 'col-md-5',
        type: 'chart-bar',
        options: {
            tab: 'analysis', row: 3,
            horizontal: true,
            height: 140,
            barHeight: '55%',
            colors: ['#f59e0b'],
            data: [{ report: avgMId, x: 'bucket', y: 'avg_value', label: 'Avg giá trị' }],
        },
    });

    // 13. Doanh thu theo phân khúc (horizontal bar, full width)
    await upsertVisual(Visual, dashboardId, 13, {
        name: 'Doanh thu theo Phân khúc (Profit by Segment)',
        dashboard: dashboardId, ordering: 13, size: 'col-md-12',
        type: 'chart-bar',
        options: {
            tab: 'analysis', row: 4,
            horizontal: true,
            height: 280,
            barHeight: '55%',
            colors: ['#ef4444', '#10b981', '#f59e0b', '#3b82f6'],
            data: [{ report: segmentRevenueId, x: 'segment_name', y: 'revenue', label: 'Doanh thu' }],
            cross_filter: { field: 'segment_name' },
        },
    });

    // ── Tab Details — visuals (ordering 14-20) ──────────────────────────────

    // 14. RFM Segment Treemap (reuse segmentId)
    await upsertVisual(Visual, dashboardId, 14, {
        name: 'RFM Segment Treemap',
        dashboard: dashboardId, ordering: 14, size: 'col-md-6',
        type: 'chart-treemap',
        options: {
            tab: 'details', row: 1,
            height: 320,
            data: [{ report: segmentId, x: 'segment_name', y: 'customer_count' }],
            cross_filter: { field: 'segment_name' },
        },
    });

    // 15. RFM Segment Bubble (bubble per segment, size=revenue)
    await upsertVisual(Visual, dashboardId, 15, {
        name: 'RFM Segment Bubble Chart',
        dashboard: dashboardId, ordering: 15, size: 'col-md-6',
        type: 'chart-scatter',
        options: {
            tab: 'details', row: 1,
            height: 320,
            show_labels: true,
            max_bubble_radius: 90,
            xaxis: { title: '', tickAmount: 3 },
            yaxis: { title: '', tickAmount: 3 },
            data: [{ report: segmentBubbleId, x: 'x', y: 'y', z: 'revenue', seri: 'segment_name' }],
        },
    });

    // 16. RFM Segment Breakdown table (reuse segmentTableId, simplified columns)
    await upsertVisual(Visual, dashboardId, 16, {
        name: 'RFM Segment Breakdown',
        dashboard: dashboardId, ordering: 16, size: 'col-md-6',
        type: 'chart-table',
        options: {
            tab: 'details', row: 2,
            data: [{ report: segmentTableId }],
            columns: [
                { key: 'segment_name',   label: 'RFM SEGMENT' },
                { key: 'customer_count', label: 'CLIENTS',            align: 'right', format: 'number' },
                { key: 'total_revenue',  label: 'REVENUE (DOANH THU)', align: 'right', format: 'short' },
            ],
            cross_filter: { field: 'segment_name', row_key: 'segment_name' },
        },
    });

    // 17. Clients by Monetary × Frequency heatmap
    await upsertVisual(Visual, dashboardId, 17, {
        name: 'Clients by Monetary Value and Frequency',
        dashboard: dashboardId, ordering: 17, size: 'col-md-6',
        type: 'chart-heatmap',
        options: {
            tab: 'details', row: 2,
            height: 300,
            palette: ['#6366f1'],
            x_order: ['> 10 Triệu₫', '3 - 10 Triệu₫', '< 3 Triệu₫'],
            y_order: ['4+ đơn', '2-3 đơn', '0-1 đơn'],
            xaxis: { title: 'Monetary Value →' },
            yaxis: { title: 'Order Frequency ↓' },
            data: [{ report: fmHeatmapId, x: 'm_bucket', y: 'f_bucket', value: 'cnt' }],
        },
    });

    // 18. Recency bucket bar
    await upsertVisual(Visual, dashboardId, 18, {
        name: 'Recency of Last Order',
        dashboard: dashboardId, ordering: 18, size: 'col-md-4',
        type: 'chart-bar',
        options: {
            tab: 'details', row: 3,
            height: 240,
            columnWidth: '55%',
            colors: ['#60a5fa'],
            data: [{ report: recencyBucketId, x: 'bucket', y: 'cnt', label: 'Clients' }],
        },
    });

    // 19. Frequency bucket bar
    await upsertVisual(Visual, dashboardId, 19, {
        name: 'Frequency of Orders',
        dashboard: dashboardId, ordering: 19, size: 'col-md-4',
        type: 'chart-bar',
        options: {
            tab: 'details', row: 3,
            height: 240,
            columnWidth: '55%',
            colors: ['#34d399'],
            data: [{ report: freqBucketId, x: 'bucket', y: 'cnt', label: 'Clients' }],
        },
    });

    // 20. Monetary bucket bar
    await upsertVisual(Visual, dashboardId, 20, {
        name: 'Monetary Value of Orders',
        dashboard: dashboardId, ordering: 20, size: 'col-md-4',
        type: 'chart-bar',
        options: {
            tab: 'details', row: 3,
            height: 240,
            columnWidth: '55%',
            colors: ['#fbbf24'],
            data: [{ report: monetaryBucketId, x: 'bucket', y: 'cnt', label: 'Clients' }],
        },
    });

    // ── Tab Dịch chuyển — visuals (ordering 21-25) ──────────────────────────

    // 21-23. 3 KPI card
    await upsertVisual(Visual, dashboardId, 21, {
        name: '↑ Nâng hạng (Upgraded)',
        dashboard: dashboardId, ordering: 21, size: 'col-md-4',
        type: 'chart-kpi',
        options: {
            tab: 'migration', row: 1,
            data: [{ report: migKpiId, y: 'upgraded', growth: false }],
            icon: 'flaticon2-graph-1', height: 90, hide_title: true,
        },
    });

    await upsertVisual(Visual, dashboardId, 22, {
        name: 'Giữ nguyên (Retained)',
        dashboard: dashboardId, ordering: 22, size: 'col-md-4',
        type: 'chart-kpi',
        options: {
            tab: 'migration', row: 1,
            data: [{ report: migKpiId, y: 'retained', growth: false }],
            icon: 'flaticon-users', height: 90, hide_title: true,
        },
    });

    await upsertVisual(Visual, dashboardId, 23, {
        name: '↓ Hạ hạng (Downgraded)',
        dashboard: dashboardId, ordering: 23, size: 'col-md-4',
        type: 'chart-kpi',
        options: {
            tab: 'migration', row: 1,
            data: [{ report: migKpiId, y: 'downgraded', growth: false }],
            icon: 'flaticon2-line-chart', height: 90, hide_title: true,
        },
    });

    // 24. Phân khúc theo tháng — stacked area chart
    await upsertVisual(Visual, dashboardId, 24, {
        name: 'Phân khúc khách hàng theo Tháng',
        dashboard: dashboardId, ordering: 24, size: 'col-md-12',
        type: 'chart-line',
        options: {
            tab: 'migration', row: 2,
            area: true,
            stack: true,
            height: 360,
            timefill_unit: 'month',
            curve: 'smooth',
            data: [
                { report: monthlySegmentId, x: 'month', y: 'customer_count', seri: 'segment_name', label: 'Số KH' },
            ],
        },
    });

    // 25. Ma trận dịch chuyển — table. Pivot script inline trong basic.
    const matrixPivotId = await upsertBasic(Basic, 'BTNET-RFM - Ma trận dịch chuyển (pivot)', {
        name: 'BTNET-RFM - Ma trận dịch chuyển (pivot)',
        model: 'btd.rfm.migration',
        orderby: 'month, desc',
        groupby: 'month, prev_month, prev_segment_code, prev_segment_name, prev_segment_order, curr_segment_code, curr_segment_name, curr_segment_order',
        timestamp: '',
        fields: [
            { col: 'month',              as: 'month',              label: 'Curr month' },
            { col: 'prev_month',         as: 'prev_month',         label: 'Prev month' },
            { col: 'prev_segment_code',  as: 'prev_segment_code',  label: 'Prev code' },
            { col: 'prev_segment_name',  as: 'prev_segment_name',  label: 'Prev' },
            { col: 'prev_segment_order', as: 'prev_segment_order', label: 'Prev order' },
            { col: 'curr_segment_code',  as: 'curr_segment_code',  label: 'Curr code' },
            { col: 'customer_count',     as: 'customer_count',     func: 'sum', label: 'Số KH' },
            { col: 'customer_count',     as: 'vip',                computed: true, label: 'Khách VIP' },
            { col: 'customer_count',     as: 'potential',          computed: true, label: 'Tiềm năng' },
            { col: 'customer_count',     as: 'new',                computed: true, label: 'Khách Mới' },
            { col: 'customer_count',     as: 'at_risk',            computed: true, label: 'Rủi ro' },
            { col: 'customer_count',     as: 'total',              computed: true, label: 'Tổng' },
        ],
        joins: [],
        domains: [],
        group_label: GROUP_LABEL,
        display_index: 18,
        read_options: {},
        roles: [],
        script: `
// B1: detect latest month → filter rows chỉ kỳ mới nhất.
let latestMonth = null;
for (const r of rows) {
    const m = String(r.month || '').slice(0, 10);
    if (!latestMonth || m > latestMonth) latestMonth = m;
}
const filtered = rows.filter(r => String(r.month || '').slice(0, 10) === latestMonth);

// B2: pivot theo prev_segment × curr_segment. Build full 4×4 grid.
const segs = [
    { code: 'vip',        name: 'Khách VIP' },
    { code: 'potential',  name: 'Tiềm năng' },
    { code: 'new',        name: 'Khách Mới' },
    { code: 'at_risk',    name: 'Rủi ro' },
];
const matrix = {};
for (const seg of segs) {
    matrix[seg.name] = { prev_segment_name: seg.name, vip: 0, potential: 0, new: 0, at_risk: 0, total: 0 };
}
for (const r of filtered) {
    const pk = r.prev_segment_name;
    const ck = r.curr_segment_code;
    if (!matrix[pk] || !ck) continue;
    const n = Number(r.customer_count) || 0;
    matrix[pk][ck] = (matrix[pk][ck] || 0) + n;
    matrix[pk].total = (matrix[pk].total || 0) + n;
}
const colTotals = { vip: 0, potential: 0, new: 0, at_risk: 0, total: 0 };
rows.length = 0;
for (const seg of segs) {
    const row = matrix[seg.name];
    colTotals.vip       += row.vip;
    colTotals.potential += row.potential;
    colTotals.new       += row.new;
    colTotals.at_risk   += row.at_risk;
    colTotals.total     += row.total;
    rows.push(row);
}
rows.push({ prev_segment_name: 'Tổng', is_total: true, ...colTotals });
`.trim(),
        description: 'Ma trận dịch chuyển pivot: mỗi row = prev_segment, cols = 4 curr_segments + Tổng. Kỳ mới nhất.',
    });

    await upsertVisual(Visual, dashboardId, 25, {
        name: 'Ma trận dịch chuyển',
        dashboard: dashboardId, ordering: 25, size: 'col-md-12',
        type: 'chart-table',
        options: {
            tab: 'migration', row: 3,
            data: [{ report: matrixPivotId }],
            columns: [
                { key: 'prev_segment_name', label: 'Kỳ trước ↓ / Kỳ này →' },
                { key: 'vip',               label: 'Khách VIP',  align: 'center', format: 'number' },
                { key: 'potential',         label: 'Tiềm năng',  align: 'center', format: 'number' },
                { key: 'new',               label: 'Khách Mới',  align: 'center', format: 'number' },
                { key: 'at_risk',           label: 'Rủi ro',     align: 'center', format: 'number' },
                { key: 'total',             label: 'Tổng',       align: 'center', format: 'number' },
            ],
            heatmap: {
                // Compute direction via segment order (smaller = better).
                // Row_key trỏ tới field chứa prev_segment_order; nhưng pivot rows không có
                // field đó (chỉ có prev_segment_name). Dùng col_key_map + suy row_order từ tên.
                // Để đơn giản, gán row_key = một field custom tính từ prev_segment_name qua col_key_map lookup.
                row_key: 'prev_segment_name',
                col_key_map: { vip: 'Khách VIP', potential: 'Tiềm năng', new: 'Khách Mới', at_risk: 'Rủi ro' },
                segment_order_map: { 'Khách VIP': 1, 'Tiềm năng': 2, 'Khách Mới': 3, 'Rủi ro': 4 },
                skip: ['prev_segment_name', 'total'],
                skip_total_row: 'is_total',
                palettes: { upgraded: '#22c55e', retained: '#3b82f6', downgraded: '#ef4444' },
            },
        },
    });
};
