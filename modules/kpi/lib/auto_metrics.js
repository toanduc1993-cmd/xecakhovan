/**
 * lib/auto_metrics.js — Registry hàm tính thực đạt TỰ ĐỘNG cho Danh mục KPI (KPI NVKD).
 *
 * Mỗi loại KPI (theo kpi.definition.code) có một hàm tính số thực đạt từ dữ liệu hệ thống.
 * Khi kpi.assignment.source='auto', lib/results.compute_period() gọi compute() rồi ghi
 * kpi.actual (source_type='auto'). Job lập lịch định kỳ là ĐỢT SAU — vòng này chạy theo nút.
 *
 * - METRICS[code](db, ctx) → Number | { value, lines } (lines cho KPI nhiều loại).
 *   ctx = { salemanId, username, party_id, assignment, start: Date, end: Date }.
 * - compute(db, {definition, assignment, salemanId, start, end}) → số | {value,lines} | null.
 *   null = loại KPI chưa có hàm tự động.
 *
 * Quy ước gắn NVKD cho một đơn — đơn thuộc NVKD nếu:
 *   created_by = username (đơn App đi tuyến do NVKD lên) HOẶC support = party_id
 *   (đơn admin lên thẳng hệ thống rồi gán NVKD qua cột "Phụ trách").
 * Mọi truy vấn tham số hoá $1..$n (KHÔNG nối chuỗi).
 */
const moment = require('moment');
const roles = require('./roles');
const { parse_exclude_codes } = require('./settings');

/** Nhãn loại hàng cho KPI Doanh số (map nhóm hệ thống: G20=oem, Phân phối=khac). */
const REVENUE_LABELS = { combo: 'Combo', bac_thang: 'Bậc thang', oem: 'G20', khac: 'Phân phối' };

/**
 * Mệnh đề lọc chủ hàng cho metric. Nếu bản gán gắn chủ hàng cụ thể (ctx.owner) → đẩy
 * tham số vào `values` (giữ truy vấn tham số hoá) và trả ` AND <alias>.owner = $N`.
 * Không gắn chủ hàng (NULL = "Tất cả chủ hàng") → trả '' (giữ hành vi gộp như cũ).
 */
function owner_clause(ctx, values, alias) {
    const owner = ctx && ctx.owner != null ? Number(ctx.owner) : null;
    if (!owner) {
        return '';
    }
    values.push(owner);
    return ` AND ${alias}.owner = $${values.length}`;
}

/**
 * Tập tài khoản gắn đơn (cá nhân, HOẶC cả đội với GSBH — Cách B). ctx.usernames/party_ids/salemanIds
 * là MẢNG (compute dựng); fallback về 1 phần tử cho tương thích. Bộ lọc đơn dùng ANY(...).
 */
function sale_arrays(ctx) {
    const usernames = ctx.usernames || (ctx.username != null ? [ctx.username] : []);
    const party_ids = ctx.party_ids || (ctx.party_id != null ? [ctx.party_id] : []);
    const salemanIds = ctx.salemanIds || (ctx.salemanId != null ? [ctx.salemanId] : []);
    return { usernames, party_ids, salemanIds };
}

/**
 * KPI #1 — Số lượng khách hàng mua lại.
 * KH đã là thành viên (có đơn ĐÃ THANH TOÁN ĐỦ trước kỳ, toàn hệ thống, không huỷ) VÀ trong kỳ
 * PHÁT SINH ≥1 đơn qua NVKD (created_by hoặc support) VÀ **100% các đơn đó ĐÃ THANH TOÁN ĐỦ**
 * (payment_status=80). Tập đơn trong kỳ = đơn ĐÃ XÁC NHẬN (loại nháp 1 / đã tách 31 / huỷ 90
 * — cùng quy ước combo_all); đơn nháp treo không ảnh hưởng, nhưng còn 1 đơn XÁC NHẬN chưa trả
 * hết là KH RỚT khỏi đếm.
 * (Đổi nghiệp vụ 2026-07-15 — trước: chỉ cần ≥1 đơn trả đủ trong kỳ, đơn nợ khác không ảnh hưởng.)
 */
async function CUST_REPEAT(db, ctx) {
    const { usernames, party_ids } = sale_arrays(ctx);
    if (!usernames.length && !party_ids.length) {
        return 0;
    }
    // Lọc chủ hàng (nếu bản gán gắn chủ hàng cụ thể): tập đơn TRONG KỲ chỉ gồm đơn chủ hàng đó.
    // Tư cách "thành viên" (đơn trước kỳ) giữ phạm vi toàn hệ thống — là thành viên hệ thống.
    // GSBH: usernames/party_ids gồm CẢ ĐỘI → gộp đơn cả đội, distinct KH không trùng (Cách B).
    const values = [usernames, party_ids, ctx.start, ctx.end];
    const ownerClause = owner_clause(ctx, values, 'o');
    const r = await db.pool.query({
        text: `SELECT COUNT(*) AS c FROM (
                 SELECT o.customer
                 FROM sale_order o
                 WHERE (o.created_by = ANY($1::text[]) OR o.support = ANY($2::int[]))
                   AND o.status NOT IN (1, 31, 90)
                   AND o.created_at >= $3 AND o.created_at <= $4${ownerClause}
                   AND EXISTS (
                     SELECT 1 FROM sale_order p
                     WHERE p.customer = o.customer
                       AND p.status <> 90
                       AND p.payment_status = 80
                       AND p.created_at < $3
                   )
                 GROUP BY o.customer
                 HAVING COUNT(*) FILTER (WHERE o.payment_status <> 80) = 0
               ) t`,
        values,
    });
    return parseInt(r.rows[0] && r.rows[0].c, 10) || 0;
}

/**
 * Combo chế độ 'all' — TỔNG SL MỌI product is_combo bán ra trong kỳ (đơn ĐÃ XÁC NHẬN
 * + đã thanh toán ÍT NHẤT 1 PHẦN; loại nháp/đã tách/huỷ), KHÔNG theo danh sách.
 * lines = breakdown từng combo ĐÃ BÁN (target=null, chỉ xem thực đạt).
 */
async function combo_all(db, ctx) {
    const { usernames, party_ids } = sale_arrays(ctx);
    const values = [usernames, party_ids, ctx.start, ctx.end];
    const ownerClause = owner_clause(ctx, values, 'o');
    const r = await db.pool.query({
        text: `SELECT l.product AS product, COALESCE(SUM(l.quantity), 0) AS qty
               FROM sale_order o
               JOIN sale_order_line l ON l.order_id = o.id
               JOIN product p ON p.id = l.product
               WHERE (o.created_by = ANY($1::text[]) OR o.support = ANY($2::int[]))
                 AND o.status NOT IN (1, 31, 90)
                 AND o.payment_status >= 20
                 AND o.created_at >= $3 AND o.created_at <= $4
                 AND p.is_combo = true${ownerClause}
               GROUP BY l.product`,
        values,
    });
    const ids = r.rows.map((row) => Number(row.product));
    const nameById = {};
    if (ids.length) {
        const prods = await db.getModel('product').search([['id', 'IN', ids]], { fields: ['id', 'code', 'name'] });
        for (const p of prods) {
            nameById[p.id] = p.code ? `${p.code} — ${p.name}` : p.name;
        }
    }
    let value = 0;
    const lines = r.rows.map((row) => {
        const pid = Number(row.product);
        const actual = Number(row.qty) || 0;
        value += actual;
        return { key: `combo:${pid}`, label: nameById[pid] || `Combo #${pid}`, target: null, actual, pct: null };
    });
    return { value, lines };
}

/**
 * KPI #2 — Số lượng Combo trọng điểm. Cấu hình combo ở assignment.meta.combos =
 * [{ product, qty }] + meta.combo_mode ('per_combo' | 'total' | 'all').
 * Trả { value, lines } — value = tổng SL combo bán ra trong kỳ. Đơn tính vào KPI: đã XÁC NHẬN
 * (loại nháp 1 / đã tách 31 / huỷ 90) VÀ đã thanh toán ÍT NHẤT 1 PHẦN (payment_status >= 20,
 * gồm 20 = 1 phần, 80 = đủ);
 * lines = breakdown TỪNG combo { key, label(tên combo), target, actual, pct }.
 * - per_combo: target từng combo = qty cấu hình → pct từng combo.
 * - total: chỉ tiêu là TỔNG (meta.combo_total) → từng combo target=null (chỉ xem thực đạt).
 * - all: TẤT CẢ combo (mọi product is_combo), không theo danh sách → xem combo_all().
 */
async function COMBO_KEY(db, ctx) {
    const meta = (ctx.assignment && ctx.assignment.meta) || {};
    const { usernames, party_ids } = sale_arrays(ctx);
    if (!usernames.length && !party_ids.length) {
        return { value: 0, lines: [] };
    }
    if (meta.combo_mode === 'all') {
        return combo_all(db, ctx);
    }
    const combos = Array.isArray(meta.combos) ? meta.combos : [];
    const ids = combos.map((c) => Number(c.product)).filter(Boolean);
    if (!ids.length) {
        return { value: 0, lines: [] };
    }
    const perCombo = meta.combo_mode !== 'total';
    const values = [usernames, party_ids, ctx.start, ctx.end, ids];
    const ownerClause = owner_clause(ctx, values, 'o');
    const r = await db.pool.query({
        text: `SELECT l.product AS product, COALESCE(SUM(l.quantity), 0) AS qty
               FROM sale_order o
               JOIN sale_order_line l ON l.order_id = o.id
               WHERE (o.created_by = ANY($1::text[]) OR o.support = ANY($2::int[]))
                 AND o.status NOT IN (1, 31, 90)
                 AND o.payment_status >= 20
                 AND o.created_at >= $3 AND o.created_at <= $4
                 AND l.product = ANY($5::int[])${ownerClause}
               GROUP BY l.product`,
        values,
    });
    const soldByProduct = {};
    for (const row of r.rows) {
        soldByProduct[Number(row.product)] = Number(row.qty) || 0;
    }
    // Tên combo để liệt kê cụ thể.
    const prods = await db.getModel('product').search([['id', 'IN', ids]], { fields: ['id', 'code', 'name'] });
    const nameById = {};
    for (const p of prods) {
        nameById[p.id] = p.code ? `${p.code} — ${p.name}` : p.name;
    }
    let value = 0;
    const lines = combos.map((c) => {
        const pid = Number(c.product);
        const actual = soldByProduct[pid] || 0;
        value += actual;
        const target = perCombo ? (Number(c.qty) || 0) : null;
        return {
            key: `combo:${pid}`,
            label: nameById[pid] || `Combo #${pid}`,
            target,
            actual,
            pct: target && target > 0 ? Math.round((actual / target) * 1000) / 10 : null,
        };
    });
    return { value, lines };
}

/**
 * "Doanh số sau CK" (dt) theo loại hàng — lấy TỔNG cost từ `vw_sale_report_combo`
 * (cost = giá sau CK × SL × (1+VAT), khớp cột "Thành tiền sau CK" của báo cáo bán hàng;
 * view này TÁCH COMBO + resolve sản phẩm chuẩn hơn vw_sale_gt_report), theo NGÀY CÔNG NỢ.
 * Phân loại combo/bac_thang/oem/khac bằng bt_product_category + product_combo.
 * QUAN TRỌNG — thứ tự xét: combo → oem → bac_thang → khac(is_other) → other. Vì:
 * (1) dòng view là mức SP CHA, SP cha combo thường bị gắn cờ is_other → xét cờ trước
 *     thì doanh số combo bị nuốt vào 'khac' (bug T06/2026, dòng Combo mọi NVBH đều 0);
 * (2) SP bậc thang (Redbull, Coke, mì...) gắn CẢ is_other lẫn is_bac_thang → is_bac_thang
 *     phải ưu tiên hơn, không thì dòng Bậc thang của NVKD cũng về 0 (is_other chỉ là fallback).
 * Loại trừ các mã SP trong ctx.excludeCodes. Trả { combo, bac_thang, oem, khac, other }
 * (other = nhóm chưa gán loại hàng + phí/chiết khấu đơn trả — nơi gọi tự quyết gộp vào đâu).
 * - byOwnerOnly=true (giám đốc kênh): lọc theo ctx.channelOwner, KHÔNG lọc support/created_by.
 * - byOwnerOnly=false (NVKD): (created_by ∈ usernames OR support ∈ party_ids) + owner nếu gán.
 */
async function revenue_from_gt(db, ctx, { byOwnerOnly } = {}) {
    const values = [ctx.start, ctx.end];
    let personClause;
    let joinSO = '';
    if (byOwnerOnly) {
        values.push(Number(ctx.channelOwner));
        personClause = `g.owner = $${values.length}`;
    } else {
        joinSO = 'JOIN sale_order so ON so.id = g.sale_order_id';
        const sa = sale_arrays(ctx);
        values.push(sa.usernames);
        const u = `$${values.length}`;
        values.push(sa.party_ids);
        const pp = `$${values.length}`;
        personClause = `(so.created_by = ANY(${u}::text[]) OR g.support = ANY(${pp}::int[]))`;
        if (ctx.owner != null) {
            values.push(Number(ctx.owner));
            personClause += ` AND g.owner = $${values.length}`;
        }
    }
    let excludeClause = '';
    const codes = ctx.excludeCodes || [];
    if (codes.length) {
        values.push(codes);
        excludeClause = ` AND NOT (COALESCE(g.product_code, '') = ANY($${values.length}::text[]))`;
    }
    const r = await db.pool.query({
        text: `SELECT
                 CASE WHEN EXISTS (SELECT 1 FROM product_combo pcx WHERE pcx.product = g.product) THEN 'combo'
                      WHEN cat.is_oem THEN 'oem'
                      WHEN cat.is_bac_thang THEN 'bac_thang'
                      WHEN cat.is_other THEN 'khac'
                      ELSE 'other' END AS grp,
                 COALESCE(SUM(g.price_discounted * g.quantity * (1 + g.vat / 100)), 0) AS dt
               FROM vw_sale_report_combo g
               LEFT JOIN bt_product_category cat ON cat.id = g.product
               ${joinSO}
               WHERE ${personClause}
                 AND g.order_date >= $1 AND g.order_date <= $2${excludeClause}
               GROUP BY grp`,
        values,
    });
    // GIỮ LẠI 'other' (nhóm chưa gán loại hàng + phí/chiết khấu đơn trả — H1) để nơi gọi tự quyết
    // gộp vào đâu. KPI kênh (giám đốc) gộp 'other' vào Hàng Phân phối; KPI NVKD không dùng 'other'.
    const out = { combo: 0, bac_thang: 0, oem: 0, khac: 0, other: 0 };
    for (const row of r.rows) {
        if (out[row.grp] != null) {
            out[row.grp] = Number(row.dt) || 0;
        }
    }
    return out;
}

/**
 * KPI #3 — Doanh số. THỰC THU (mẫu số %) lấy từ vw_bt_collection_detail (thu_*, theo ngày thu).
 * "Doanh số sau CK" (revenue) lấy từ vw_sale_report_combo (theo ngày công nợ) + loại trừ mã SP.
 * Cấu hình assignment.meta.revenue_lines = [{ key, target }] (key ∈ combo/bac_thang/oem/khac).
 * GSBH: usernames/party_ids gồm cả đội → cộng toàn đội (Cách B).
 */
async function REVENUE_COLLECTED(db, ctx) {
    const cfg = (ctx.assignment && ctx.assignment.meta && ctx.assignment.meta.revenue_lines) || [];
    const { usernames, party_ids } = sale_arrays(ctx);
    if ((!usernames.length && !party_ids.length) || !cfg.length) {
        return { value: 0, revenue: 0, lines: [] };
    }
    // Thực thu kế toán (thu_*) — từ collection, theo ngày thu.
    const values = [usernames, party_ids, ctx.start, ctx.end];
    const ownerClause = owner_clause(ctx, values, 'v');
    const r = await db.pool.query({
        text: `SELECT COALESCE(SUM(v.thu_combo),0) AS thu_combo,
                      COALESCE(SUM(v.thu_bac_thang),0) AS thu_bac_thang,
                      COALESCE(SUM(v.thu_oem),0) AS thu_oem,
                      COALESCE(SUM(v.thu_khac),0) AS thu_khac
               FROM vw_bt_collection_detail v
               JOIN sale_order so ON so.id = v.sale_order_id
               WHERE (so.created_by = ANY($1::text[]) OR so.support = ANY($2::int[]))
                 AND v.effective_date >= $3 AND v.effective_date <= $4${ownerClause}`,
        values,
    });
    const thu = r.rows[0] || {};
    // Doanh số sau CK (dt) — từ view bán hàng, theo ngày công nợ, đã loại trừ mã.
    const dt = await revenue_from_gt(db, ctx, {});
    let value = 0;
    let revenue = 0;
    const lines = cfg.map((c) => {
        const actual = Number(thu[`thu_${c.key}`]) || 0;
        const rev = Number(dt[c.key]) || 0;
        const target = Number(c.target) || 0;
        value += actual;
        revenue += rev;
        return {
            key: c.key,
            label: REVENUE_LABELS[c.key] || c.key,
            target,
            actual, // thực thu kế toán (collection)
            revenue: rev, // doanh số sau chiết khấu (vw_sale_report_combo)
            pct: target > 0 ? Math.round((actual / target) * 1000) / 10 : 0,
        };
    });
    return { value, revenue, lines };
}

/**
 * KPI "Doanh số kênh" (gán cho giám đốc kênh) — tham chiếu 1 chỉ tiêu kênh (kpi.channel.target).
 * Chỉ tiêu loại hàng suy theo tỉ lệ (mặc định G20 20% / Phân phối 80%) trên TỔNG chỉ tiêu kênh.
 * Doanh số sau CK: G20 = 'oem'; Hàng Phân phối = 'khac' + 'other' → tổng kênh = oem+khac+other.
 * Thực đạt = doanh số TOÀN KÊNH theo thực thu kế toán (vw_bt_collection_detail lọc theo owner của
 * chỉ tiêu kênh) — KHÁC KPI cá nhân: KHÔNG lọc support/created_by. Thực thu Hàng Phân phối
 * = thu_khac + thu_chua_phan_loai (đối xứng 'khac' + 'other' của vế doanh số sau CK).
 * cfg = assignment.meta.channel = { target_id, ratio: { oem, khac } }.
 */
async function CHANNEL_REVENUE(db, ctx) {
    const cfg = ctx.assignment && ctx.assignment.meta && ctx.assignment.meta.channel;
    if (!cfg || !cfg.target_id) {
        return { value: 0, revenue: 0, lines: [] };
    }
    const ct = (await db.getModel('kpi.channel.target').search([['id', '=', cfg.target_id]], { fields: ['id', 'owner', 'amount'] }))[0];
    if (!ct || !ct.owner) {
        return { value: 0, revenue: 0, lines: [] };
    }
    const total = Number(ct.amount) || 0;
    const rOem = Number(cfg.ratio && cfg.ratio.oem) || 0;
    const rKhac = Number(cfg.ratio && cfg.ratio.khac) || 0;
    // THỰC THU (mẫu số %) từ collection theo owner + ngày thu.
    // Hàng Phân phối = thu_khac + thu_chua_phan_loai (phí/CK đơn trả + SP chưa gán loại hàng)
    // — ĐỐI XỨNG với vế doanh số sau CK bên dưới (khac + other), không bỏ sót "other".
    const r = await db.pool.query({
        text: `SELECT COALESCE(SUM(thu_oem),0) AS thu_oem,
                      COALESCE(SUM(thu_khac),0) + COALESCE(SUM(thu_chua_phan_loai),0) AS thu_khac
               FROM vw_bt_collection_detail
               WHERE owner = $1 AND effective_date >= $2 AND effective_date <= $3`,
        values: [ct.owner, ctx.start, ctx.end],
    });
    const row = r.rows[0] || {};
    const actOem = Number(row.thu_oem) || 0;
    const actKhac = Number(row.thu_khac) || 0;
    // DOANH SỐ SAU CK từ view bán hàng theo owner + ngày công nợ + loại trừ mã.
    // G20 = 'oem'. Hàng Phân phối = TẤT CẢ còn lại: 'khac' + 'other' + 'combo' + 'bac_thang'
    // (combo/bac_thang nay tách nhóm riêng khỏi 'khac' cho KPI NVKD — kênh vẫn gộp về Phân phối
    // nên TỔNG kênh KHÔNG ĐỔI; other = nhóm chưa gán loại hàng + phí/chiết khấu đơn trả — H1).
    const dt = await revenue_from_gt(db, { start: ctx.start, end: ctx.end, channelOwner: ct.owner, excludeCodes: ctx.excludeCodes }, { byOwnerOnly: true });
    const revOem = Number(dt.oem) || 0;
    const revKhac = (Number(dt.khac) || 0) + (Number(dt.other) || 0) + (Number(dt.combo) || 0) + (Number(dt.bac_thang) || 0);
    const tgtOem = (total * rOem) / 100;
    const tgtKhac = (total * rKhac) / 100;
    const pct = (a, t) => (t > 0 ? Math.round((a / t) * 1000) / 10 : 0);
    const lines = [
        { key: 'oem', label: 'Hàng G20', target: tgtOem, actual: actOem, revenue: revOem, pct: pct(actOem, tgtOem) },
        { key: 'khac', label: 'Hàng Phân phối', target: tgtKhac, actual: actKhac, revenue: revKhac, pct: pct(actKhac, tgtKhac) },
    ];
    return { value: actOem + actKhac, revenue: revOem + revKhac, lines };
}

const METRICS = {
    CUST_REPEAT,
    COMBO_KEY,
    REVENUE_COLLECTED,
    CHANNEL_REVENUE,
};

/**
 * REFERENCES — "số tham chiếu tự động" cho KPI NHẬP TAY. KHÁC METRICS (ghi thẳng actual):
 * reference CHỈ tính để HIỂN THỊ cạnh ô nhập (gợi ý/trần), KHÔNG ghi kpi.actual.
 * REFERENCES[code](db, ctx) → { value: Number, label: String }.
 */

/**
 * KPI "Khách hàng mới" — số THAM CHIẾU (điều kiện A, tự động): khách mới (do NVKD tạo trong kỳ)
 * có ≥1 đơn CHỨA COMBO đã thanh toán. Số CHỐT (điều kiện B: check-in + ảnh) do người nhập tay.
 * Lưu ý 2 id khác nhau: wh_customer.created_by_saleman = account id (salemanId);
 * đơn combo gắn NVKD theo (sale_order.support = party_id OR created_by = username) — bắt cả
 * đơn App (created_by) lẫn đơn back-office gán phụ trách (support), đồng bộ KPI #1/#2/#3.
 */
// Nhãn của số tham chiếu (tách riêng để khi query lỗi/thiếu nguồn vẫn hiện được layout).
// label = nhãn số tự động (điều kiện A); input_label = nhãn ô nhập tay (điều kiện B).
const REFERENCE_META = {
    CUST_NEW_QUALIFIED: { label: 'Khách hàng mới đã mua combo và thanh toán', input_label: 'Sale đã check-in' },
};

async function CUST_NEW_QUALIFIED(db, ctx) {
    const meta = REFERENCE_META.CUST_NEW_QUALIFIED;
    const { usernames, party_ids, salemanIds } = sale_arrays(ctx);
    if (!usernames.length && !party_ids.length) {
        return Object.assign({ value: 0 }, meta);
    }
    const values = [salemanIds, ctx.start, ctx.end, party_ids, usernames];
    const ownerClause = owner_clause(ctx, values, 'o');
    const r = await db.pool.query({
        text: `SELECT COUNT(DISTINCT c.id) AS c
               FROM wh_customer c
               WHERE c.created_by_saleman = ANY($1::int[])
                 AND c.created_at >= $2 AND c.created_at <= $3
                 AND EXISTS (
                   SELECT 1 FROM sale_order o
                   JOIN sale_order_line l ON l.order_id = o.id
                   JOIN product p ON p.id = l.product
                   WHERE o.customer = c.id
                     AND (o.support = ANY($4::int[]) OR o.created_by = ANY($5::text[]))
                     AND o.payment_status = 80
                     AND o.status <> 90
                     AND p.is_combo = true${ownerClause}
                 )`,
        values,
    });
    return Object.assign({ value: Number(r.rows[0] && r.rows[0].c) || 0 }, meta);
}

const REFERENCES = {
    CUST_NEW_QUALIFIED,
};

/**
 * Đọc + parse mã SP loại trừ khỏi "Doanh số sau CK" MỘT LẦN (setting KPI chung).
 * Dùng ở màn Kết quả để nạp trước, truyền xuống compute → tránh đọc res.setting lặp mỗi assignment.
 * Thiếu/lỗi setting → [] (không loại trừ).
 */
async function read_exclude_codes(db) {
    try {
        return parse_exclude_codes(await db.getModel('res.setting').readStr('kpi.revenue.exclude_codes'));
    } catch (e) {
        return [];
    }
}

/** period 'YYYY-MM' → { start, end } (đầu/cuối tháng). */
function period_range(period) {
    const start = moment(period, 'YYYY-MM').startOf('month').toDate();
    const end = moment(period, 'YYYY-MM').endOf('month').toDate();
    return { start, end };
}

/**
 * Đội của GSBH (Cách B) = NVKD cùng CHỦ HÀNG.
 * - owner có giá trị → đội = NVKD của chủ hàng đó.
 * - owner trống → đội = NVKD của CÁC chủ hàng mà GSBH thuộc về (wh_storer_user của GSBH).
 * Trả [{ id, username, party_id }] (KHÔNG gồm GSBH; loại người có role tường minh GDKD/GSBH).
 */
async function team_accounts(db, { gsbh, owner }) {
    const StorerUser = db.getModel('wh.storer.user');
    let storerIds;
    if (owner != null) {
        storerIds = [Number(owner)];
    } else {
        const mine = await StorerUser.search([['party', '=', gsbh.party_id]], { fields: ['storer'] });
        storerIds = [...new Set(mine.map((s) => s.storer).filter((v) => v != null))];
    }
    if (!storerIds.length) {
        return [];
    }
    const members = await StorerUser.search([['storer', 'IN', storerIds]], { fields: ['party'] });
    const partyIds = [...new Set(members.map((m) => m.party).filter((v) => v != null))];
    if (!partyIds.length) {
        return [];
    }
    const accounts = await db.getModel('user').search([['party_id', 'IN', partyIds]], { fields: ['id', 'username', 'party_id'] });
    const explicit = await roles.explicit_map(db, accounts.map((a) => a.id));
    return accounts.filter((a) => a.id !== gsbh.id && explicit[a.id] !== 'GDKD' && explicit[a.id] !== 'GSBH');
}

/**
 * Dựng tập tài khoản gắn đơn cho 1 assignment: cá nhân, HOẶC cả đội nếu role = GSBH (Cách B).
 * Trả null nếu không tìm thấy account. ctx kèm usernames/party_ids/salemanIds (mảng) + owner.
 */
async function build_sale_context(db, { definition, assignment, salemanId, excludeCodes: excludeCodesIn }) {
    const acc = await db.getModel('user').first([['id', '=', salemanId]], { fields: ['id', 'username', 'party_id'] });
    if (!acc) {
        return null;
    }
    const owner = assignment && assignment.owner != null ? assignment.owner : null;
    const explicit = await roles.explicit_map(db, [salemanId]);
    const role = explicit[salemanId] || roles.derive([{ definition }]);
    let accounts = [acc];
    if (role === 'GSBH') {
        const team = await team_accounts(db, { gsbh: acc, owner });
        accounts = accounts.concat(team);
    }
    // Mã SP loại trừ khỏi "Doanh số sau CK" (setting KPI chung). Lỗi/thiếu → [].
    // Cho phép caller nạp sẵn 1 lần (tránh đọc res.setting lặp lại mỗi assignment ở màn Kết quả).
    let excludeCodes = Array.isArray(excludeCodesIn) ? excludeCodesIn : null;
    if (excludeCodes === null) {
        excludeCodes = [];
        try {
            excludeCodes = parse_exclude_codes(await db.getModel('res.setting').readStr('kpi.revenue.exclude_codes'));
        } catch (e) { /* setting chưa có → không loại trừ */ }
    }
    return {
        acc,
        role,
        owner,
        excludeCodes,
        usernames: accounts.map((a) => a.username).filter((v) => v != null),
        party_ids: accounts.map((a) => a.party_id).filter((v) => v != null),
        salemanIds: accounts.map((a) => a.id).filter((v) => v != null),
    };
}

/**
 * Tính thực đạt tự động cho 1 assignment. Trả null nếu loại KPI chưa có hàm tự động.
 * GSBH (role) → cuộn trên tập đơn {GSBH + đội NVKD cùng chủ hàng} (Cách B).
 */
async function compute(db, { definition, assignment, salemanId, start, end, excludeCodes }) {
    if (!definition || !definition.code || !METRICS[definition.code]) {
        return null;
    }
    const sc = await build_sale_context(db, { definition, assignment, salemanId, excludeCodes });
    if (!sc) {
        return 0;
    }
    return METRICS[definition.code](db, {
        salemanId,
        usernames: sc.usernames,
        party_ids: sc.party_ids,
        salemanIds: sc.salemanIds,
        owner: sc.owner,
        excludeCodes: sc.excludeCodes,
        assignment,
        start,
        end,
    });
}

/**
 * Tính SỐ THAM CHIẾU cho 1 assignment (KPI manual). Trả null nếu loại KPI không có reference.
 * { value, label } — chỉ để hiển thị, KHÔNG ghi kpi.actual.
 */
async function reference(db, { definition, assignment, salemanId, start, end }) {
    if (!definition || !definition.code || !REFERENCES[definition.code]) {
        return null;
    }
    const sc = await build_sale_context(db, { definition, assignment, salemanId });
    if (!sc) {
        return { value: 0, label: '' };
    }
    return REFERENCES[definition.code](db, {
        salemanId,
        usernames: sc.usernames,
        party_ids: sc.party_ids,
        salemanIds: sc.salemanIds,
        owner: sc.owner,
        excludeCodes: sc.excludeCodes,
        assignment,
        start,
        end,
    });
}

module.exports = { METRICS, compute, REFERENCES, REFERENCE_META, reference, period_range, read_exclude_codes, REVENUE_LABELS };
