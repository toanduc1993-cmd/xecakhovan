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
const settings = require('./settings');

/** Nhãn loại hàng cho KPI Doanh số (map nhóm hệ thống: G20=oem, Phân phối=khac). */
const REVENUE_LABELS = { combo: 'Combo', bac_thang: 'Bậc thang', oem: 'G20', khac: 'Phân phối' };

/**
 * HAI CẶP NHÓM của "Báo cáo đối soát KPI BTNet" (btnet-dashboards).
 *
 * Mỗi cặp là một phép chia ĐỘC LẬP và ĐẦY ĐỦ trên cùng số tiền thu — tổng mỗi cặp bằng nhau và
 * bằng tổng thu. Vì vậy TUYỆT ĐỐI không cộng chéo hai cặp (combo + G20 = phồng gần gấp đôi):
 * mỗi cặp là một KPI riêng.
 *
 * `col`  — cột thực thu trên view (đã phân bổ tới dòng hàng, đã trừ phiếu trả hàng).
 * `dt`   — biểu thức phân loại dòng hàng ở vế "doanh số sau CK" (vw_sale_report_combo). PHẢI khớp
 *          từng chữ với CASE của view thì tử số và mẫu số mới cùng ngữ nghĩa.
 *
 * Cặp 1 áp ưu tiên combo > bậc thang (giống view). Cặp 2 KHÔNG áp ưu tiên — sản phẩm bật cả hai
 * cờ bị chặn ở khâu cấu hình (bt.product.category._assert_group_exclusive); dữ liệu cũ sai thì
 * để tổng cặp 2 lệch cho nghiệp vụ thấy mà sửa nguồn, không che bằng ưu tiên ngầm.
 */
const IS_COMBO_SQL = "EXISTS (SELECT 1 FROM product_combo pcx WHERE pcx.product = g.product)";
const REVENUE_PAIRS = {
    pair1: {
        label: 'Combo / Bậc thang',
        keys: [
            { key: 'combo', label: 'Combo', col: 'thu_c1_combo', dt: IS_COMBO_SQL },
            { key: 'bac_thang', label: 'Bậc thang', col: 'thu_c1_bac_thang', dt: `COALESCE(cat.is_bac_thang, false) AND NOT ${IS_COMBO_SQL}` },
            { key: 'chua_phan_loai', label: 'Chưa phân loại', col: 'thu_c1_chua_phan_loai', dt: `NOT ${IS_COMBO_SQL} AND NOT COALESCE(cat.is_bac_thang, false)` },
        ],
    },
    pair2: {
        label: 'G20 / Phân phối',
        keys: [
            { key: 'g20', label: 'G20', col: 'thu_c2_g20', dt: 'COALESCE(cat.is_oem, false)' },
            { key: 'phan_phoi', label: 'Phân phối', col: 'thu_c2_phan_phoi', dt: 'COALESCE(cat.is_other, false)' },
            { key: 'chua_phan_loai', label: 'Chưa phân loại', col: 'thu_c2_chua_phan_loai', dt: 'NOT COALESCE(cat.is_oem, false) AND NOT COALESCE(cat.is_other, false)' },
        ],
    },
};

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
 * Mệnh đề loại trừ mã SP cho vế THỰC THU (ctx.excludeCollected — chỉ có khi cấu hình bật
 * collected cho KPI này). Alias phải là view có cột product_code (vw_bt_collection_product /
 * vw_sale_report_combo). Không bật → chuỗi rỗng, truy vấn y như cũ.
 */
function collected_exclude_clause(ctx, values, alias) {
    const codes = (ctx && ctx.excludeCollected) || [];
    if (!codes.length) {
        return '';
    }
    values.push(codes);
    return ` AND NOT (COALESCE(${alias}.product_code, '') = ANY($${values.length}::text[]))`;
}

/**
 * Danh mục sản phẩm là CÂY (product_category.parent_id). Chọn một danh mục CHA phải tính luôn
 * mọi danh mục con cháu bên dưới — nghiệp vụ chọn "Rượu - Nước" thì không phải nhớ tick từng
 * nhánh lá, và trước đây khớp tuyệt đối theo id nên chọn nhánh cha ra 0 đồng.
 *
 * Trải cây bằng CTE đệ quy ngay trong truy vấn để khỏi đi thêm một vòng DB. Dùng UNION (KHÔNG
 * phải UNION ALL) để tự dừng nếu dữ liệu lỡ có vòng cha-con.
 */
function category_tree_cte(pIds) {
    return `WITH RECURSIVE cat_tree(id) AS (
                   SELECT id FROM product_category WHERE id = ANY(${pIds}::int[])
                   UNION
                   SELECT c.id FROM product_category c JOIN cat_tree t ON c.parent_id = t.id
               )`;
}

/** Dòng hàng thuộc danh mục đã chọn (hoặc con cháu của nó). SP chưa gắn danh mục → false. */
const IN_CAT_TREE = 'COALESCE(pr.category_id IN (SELECT id FROM cat_tree), false)';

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
 * ĐƠN HOÀN TẤT — đổi nghiệp vụ 2026-08-10, hạ ngưỡng 2026-08-13.
 *
 * Trước: kỳ xét bám `sale_order.created_at`, còn "đã thanh toán" đọc payment_status ở TRẠNG THÁI
 * HIỆN TẠI → đơn tạo tháng 7 mà tháng 8 mới thu đủ tiền vẫn được tính vào KPI tháng 7 (số kỳ đã
 * chốt tự đổi theo thời gian). Nay một đơn chỉ "hoàn tất" khi đạt ĐỦ HAI điều kiện, và kỳ xét bám
 * THỜI ĐIỂM đạt đủ hai điều kiện đó:
 *   1) trạng thái đơn đạt ngưỡng ĐÃ XUẤT KHO (chốt user 2026-08-13, trước đó là "đã giao") —
 *      50 Đã xuất kho, 60 Đang giao, 61 Đã giao, 63 Đã giao một phần,
 *      80 Hoàn thành. LOẠI 40 Đã xuất một phần (phải xuất TRỌN đơn), 62 Bị trả lại và 64 Giao không thành công.
 *   2) trạng thái thanh toán = 80 Đã thanh toán (trả đủ).
 */
const EXPORTED_STATUSES = '(50, 60, 61, 63, 80)';

/**
 * CỬA SỔ CHỐT KẾT QUẢ = kỳ xét + 5 ngày (đổi nghiệp vụ 2026-08-13).
 *
 * Đơn vẫn phải PHÁT SINH trong kỳ, nhưng sự kiện giao hàng / thu đủ tiền được ghi nhận
 * đến 0h NGÀY 6 THÁNG KẾ TIẾP (kỳ 2026-07 → chốt 0h 2026-08-06). Trước đây hai sự kiện
 * này phải nằm TRONG kỳ nên đơn vắt kỳ mất trắng; nay đơn cuối tháng có 5 ngày ân hạn.
 * Tại mốc chốt, job hằng đêm tính lần cuối rồi KHOÁ kỳ (xem scheduler.js) — số bất biến.
 */
const RESULT_GRACE_DAYS = 5;

/** Mốc chốt dữ liệu của kỳ 'YYYY-MM' = 0h ngày (1 + RESULT_GRACE_DAYS) tháng kế tiếp. */
function period_cutoff(period) {
    return moment(period, 'YYYY-MM').startOf('month').add(1, 'month').add(RESULT_GRACE_DAYS, 'days').toDate();
}

/** Mốc chốt của lượt tính: compute() đặt theo kỳ bản gán; gọi lẻ thiếu cutoff → cuối cửa sổ (hành vi cũ). */
function cutoff_of(ctx) {
    return (ctx && ctx.cutoff) || ctx.end;
}

/** Đơn ĐANG hoàn tất (xét theo trạng thái hiện tại) — dùng chung cho mọi truy vấn KPI thành viên. */
function completed_sql(alias) {
    return `${alias}.status IN ${EXPORTED_STATUSES} AND ${alias}.payment_status = 80`;
}

/**
 * HAI MỐC đơn đạt điều kiện — tách riêng (đổi 2026-08-27, chốt user: XUẤT KHO phải TRONG KỲ,
 * chỉ THANH TOÁN được hưởng ân hạn +5 ngày; trước đó GREATEST gộp 2 mốc nên xuất kho cũng
 * được nới theo).
 *
 * Hệ thống KHÔNG có cột lưu hai mốc này, nên đọc từ `sale_order_history` (log ghi cùng transaction
 * với thao tác thật):
 *   - exported_at = created_at SỚM NHẤT của log 'update-status' chuyển tới trạng thái đạt ngưỡng
 *                  xuất kho (info.to ∈ 50/60/61/63/80) — lần ĐẦU chạm ngưỡng, không phải lần
 *                  cuối. Danh sách phải khớp EXPORTED_STATUSES.
 *   - paid_at     = created_at MUỘN NHẤT của log 'payment.confirm' (phiếu thu ghi log mỗi lần thu;
 *                  đơn hiện trả đủ thì log cuối chính là lúc trả hết).
 * Thiếu log (đơn cũ, hoặc thanh toán qua đường không ghi history) → fallback về created_at của đơn,
 * tức GIỮ NGUYÊN hành vi cũ cho dữ liệu lịch sử thay vì làm đơn đó biến mất khỏi mọi kỳ.
 */
function exported_at_sql(alias) {
    return `COALESCE((SELECT MIN(h1.created_at) FROM sale_order_history h1
                               WHERE h1.order_id = ${alias}.id AND h1.category = 'update-status'
                                 AND (h1.info->>'to') IN ('50', '60', '61', '63', '80')), ${alias}.created_at)`;
}

function paid_at_sql(alias) {
    return `COALESCE((SELECT MAX(h2.created_at) FROM sale_order_history h2
                               WHERE h2.order_id = ${alias}.id AND h2.category = 'payment.confirm'), ${alias}.created_at)`;
}

/**
 * Mệnh đề "KH đã là thành viên TRƯỚC kỳ" — toàn hệ thống (bất kể ai bán, chủ hàng nào).
 *
 * Thành viên tính theo KỲ GHI NHẬN, không theo mốc thô (chốt user 2026-08-13): đơn PHÁT SINH
 * trước kỳ đang xét (`p.created_at < $pStart` — nay là điều kiện NGHIỆP VỤ, không còn là bộ lọc
 * tăng tốc) và HOÀN TẤT trước hạn ghi nhận, trong đó hạn = muộn hơn giữa:
 *   - đầu kỳ đang xét ($pStart — đơn hoàn tất hẳn trước kỳ, hành vi cũ), và
 *   - MỐC CHỐT của chính tháng phát sinh đơn (đầu tháng sau + ân hạn RESULT_GRACE_DAYS ngày).
 * Nhờ vế sau, đơn tháng 7 hoàn tất trong cửa ân hạn 01–05/08 (được TÍNH cho kỳ 7) cũng cấp
 * tư cách thành viên từ kỳ 8 — nhất quán với cách quy kỳ, và chặn đếm "phát triển mới" lặp
 * 2 kỳ liên tiếp cho cùng một khách (vế NOT của VNPOST_MEMBER_NEW dùng chung mệnh đề này).
 */
function was_member_sql(custCol, pStart) {
    return `EXISTS (
                     SELECT 1 FROM sale_order p
                     WHERE p.customer = ${custCol}
                       AND ${completed_sql('p')}
                       AND p.created_at < $${pStart}
                       AND ${exported_at_sql('p')} < GREATEST(
                             $${pStart}::timestamptz,
                             date_trunc('month', p.created_at) + interval '1 month')
                       AND ${paid_at_sql('p')} < GREATEST(
                             $${pStart}::timestamptz,
                             date_trunc('month', p.created_at) + interval '1 month' + interval '${RESULT_GRACE_DAYS} days')
                   )`;
}

/**
 * KPI #1 — Số lượng khách hàng mua lại.
 * KH đã là thành viên (có đơn HOÀN TẤT trước kỳ, toàn hệ thống) VÀ đơn ĐẦU TIÊN phát sinh
 * trong kỳ qua NVKD (created_by hoặc support) đã XUẤT KHO + THU ĐỦ trước mốc chốt.
 *
 * Đổi nghiệp vụ 2026-08-13 — ĐƠN ĐẦU TIÊN + CỬA SỔ CHỐT +5 NGÀY (thay rule "100% đơn của kỳ
 * phải hoàn tất trong kỳ" chốt 2026-07-15/2026-08-10):
 *   - Chỉ xét ĐƠN PHÁT SINH SỚM NHẤT trong kỳ của mỗi KH (đơn đã xác nhận — loại nháp 1 /
 *     đã tách 31 / huỷ 90). Đơn đầu đã xuất kho + thu đủ → KH ĐẠT, các đơn sau chưa trả đủ không
 *     kéo KH rớt. Đơn đầu chưa hoàn tất → KH KHÔNG đạt, dù đơn sau đã trả đủ (chốt user).
 *   - Đổi 2026-08-27 (chốt user): XUẤT KHO phải TRONG KỲ (≤ cuối kỳ); chỉ THU ĐỦ TIỀN được
 *     ghi nhận đến MỐC CHỐT = 0h ngày 6 tháng kế tiếp (period_cutoff) — ân hạn +5 ngày chỉ áp
 *     cho thanh toán, không áp cho xuất kho.
 * Đơn vẫn phải PHÁT SINH trong kỳ; đơn tạo tháng trước hoàn tất tháng này không tính cho kỳ nào.
 * Đổi 2026-08-27 — LOẠI ĐƠN 0 ĐỒNG (total_cost > 0): đơn trả thưởng cho thành viên có giá trị 0
 * và không bao giờ thanh toán; nếu không loại, nó bị DISTINCT ON bắt làm "đơn đầu tiên" và KH
 * rớt oan dù đơn mua thật sau đó đã hoàn tất (báo user 2026-08-27).
 */
async function CUST_REPEAT(db, ctx) {
    const { usernames, party_ids } = sale_arrays(ctx);
    if (!usernames.length && !party_ids.length) {
        return 0;
    }
    // Lọc chủ hàng (nếu bản gán gắn chủ hàng cụ thể): tập đơn TRONG KỲ chỉ gồm đơn chủ hàng đó.
    // Tư cách "thành viên" (đơn trước kỳ) giữ phạm vi toàn hệ thống — là thành viên hệ thống.
    // GSBH: usernames/party_ids gồm CẢ ĐỘI → gộp đơn cả đội, distinct KH không trùng (Cách B).
    const values = [usernames, party_ids, ctx.start, ctx.end, cutoff_of(ctx)];
    const ownerClause = owner_clause(ctx, values, 'o');
    const r = await db.pool.query({
        text: `SELECT COUNT(*) AS c FROM (${cust_repeat_rows(ownerClause)}) t`,
        values,
    });
    return parseInt(r.rows[0] && r.rows[0].c, 10) || 0;
}

/**
 * Thân truy vấn CHUNG của CUST_REPEAT (đếm) và cust_repeat_details (danh sách) — một nguồn sự thật
 * để hai bên không bao giờ lệch điều kiện. Trả các dòng `customer` đạt KPI trong kỳ.
 * Tham số cố định: $1 usernames, $2 party_ids, $3 start, $4 end, $5 cutoff (+ ownerClause nếu có).
 *
 * DISTINCT ON lấy đơn PHÁT SINH SỚM NHẤT trong kỳ của từng KH (tie-break theo id cho ổn định);
 * lọc hoàn tất đặt Ở NGOÀI subquery để "đơn đầu chưa hoàn tất" loại hẳn KH, không rơi xuống
 * đơn kế tiếp. qualified_at/completed chạy trên alias f (đã SELECT đủ cột id/created_at/status/
 * payment_status mà hai biểu thức đó cần).
 */
function cust_repeat_rows(ownerClause) {
    return `SELECT f.customer
                 FROM (
                   SELECT DISTINCT ON (o.customer) o.id, o.customer, o.created_at, o.status, o.payment_status
                   FROM sale_order o
                   WHERE (o.created_by = ANY($1::text[]) OR o.support = ANY($2::int[]))
                     AND o.status NOT IN (1, 31, 90)
                     AND o.total_cost > 0
                     AND o.created_at >= $3 AND o.created_at <= $4${ownerClause}
                     AND ${was_member_sql('o.customer', 3)}
                   ORDER BY o.customer, o.created_at, o.id
                 ) f
                 WHERE ${completed_sql('f')}
                   AND ${exported_at_sql('f')} <= $4
                   AND ${paid_at_sql('f')} < $5`;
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
    //
    // HAI NGUỒN có chủ đích:
    // - Bình thường: view MỨC PHIẾU (vw_bt_collection_detail) — nguồn từ đầu của KPI này,
    //   giữ nguyên để số các bản gán đang chạy không xê dịch.
    // - Khi kỳ này BẬT loại trừ thực thu cho KPI này (ctx.excludeCollected): buộc chuyển view
    //   MỨC SẢN PHẨM (vw_bt_collection_product) vì view phiếu không có cột sản phẩm để loại.
    //   Phân loại 2 view lệch ~0,5% ở phần "chưa phân loại" (đo lab 2026-08-06) — chấp nhận,
    //   vì đã bật loại trừ nghĩa là kỳ đó chủ đích đổi số. Map cột: combo→thu_c1_combo,
    //   bac_thang→thu_c1_bac_thang, oem→thu_c2_g20, khac→thu_c2_phan_phoi.
    const values = [usernames, party_ids, ctx.start, ctx.end];
    const ownerClause = owner_clause(ctx, values, 'v');
    const exCollected = collected_exclude_clause(ctx, values, 'v');
    const thuText = exCollected
        ? `SELECT COALESCE(SUM(v.thu_c1_combo),0) AS thu_combo,
                  COALESCE(SUM(v.thu_c1_bac_thang),0) AS thu_bac_thang,
                  COALESCE(SUM(v.thu_c2_g20),0) AS thu_oem,
                  COALESCE(SUM(v.thu_c2_phan_phoi),0) AS thu_khac
           FROM vw_bt_collection_product v
           JOIN sale_order so ON so.id = v.sale_order_id
           WHERE (so.created_by = ANY($1::text[]) OR so.support = ANY($2::int[]))
             AND v.effective_date >= $3 AND v.effective_date <= $4${ownerClause}${exCollected}`
        : `SELECT COALESCE(SUM(v.thu_combo),0) AS thu_combo,
                  COALESCE(SUM(v.thu_bac_thang),0) AS thu_bac_thang,
                  COALESCE(SUM(v.thu_oem),0) AS thu_oem,
                  COALESCE(SUM(v.thu_khac),0) AS thu_khac
           FROM vw_bt_collection_detail v
           JOIN sale_order so ON so.id = v.sale_order_id
           WHERE (so.created_by = ANY($1::text[]) OR so.support = ANY($2::int[]))
             AND v.effective_date >= $3 AND v.effective_date <= $4${ownerClause}`;
    const r = await db.pool.query({ text: thuText, values });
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
 * THỰC THU của một cặp nhóm — đọc thẳng view đã phân bổ tới dòng hàng
 * (vw_bt_collection_product). Dùng view này thay view mức phiếu để KPI và "Báo cáo đối soát KPI
 * BTNet" cùng một nguồn: tổng hai bên khớp tuyệt đối, và phiếu trả hàng (dòng âm) đã được trừ sẵn.
 * Ngày lọc là `effective_date` của view — đúng ngày phiếu thu, trừ phiếu trả trước lấy ngày
 * chứng từ công nợ (chênh nhiều nhất 1 ngày, không lệch tháng trên dữ liệu hiện có).
 */
async function collected_pair(db, ctx, pairId) {
    const pair = REVENUE_PAIRS[pairId];
    const { usernames, party_ids } = sale_arrays(ctx);
    if (!usernames.length && !party_ids.length) {
        return {};
    }
    const values = [usernames, party_ids, ctx.start, ctx.end];
    const ownerClause = owner_clause(ctx, values, 'v');
    // Loại trừ mã SP khỏi THỰC THU (nếu kỳ bật collected cho KPI này) — view mức SP nên loại
    // thẳng theo product_code, phiếu trả hàng (dòng âm) của mã đó cũng bị loại theo (nhất quán).
    const exCollected = collected_exclude_clause(ctx, values, 'v');
    const cols = pair.keys.map((k) => `COALESCE(SUM(v.${k.col}), 0) AS ${k.key}`).join(', ');
    const r = await db.pool.query({
        text: `SELECT ${cols}
               FROM vw_bt_collection_product v
               JOIN sale_order so ON so.id = v.sale_order_id
               WHERE (so.created_by = ANY($1::text[]) OR so.support = ANY($2::int[]))
                 AND v.effective_date >= $3 AND v.effective_date <= $4${ownerClause}${exCollected}`,
        values,
    });
    return r.rows[0] || {};
}

/**
 * DOANH SỐ SAU CK của một cặp nhóm (cột tham khảo cạnh thực thu) — vẫn lấy ở vw_sale_report_combo
 * theo NGÀY CÔNG NỢ, nhưng phân loại bằng đúng biểu thức của cặp (xem REVENUE_PAIRS) để so được
 * với vế thực thu. Loại trừ mã SP (cấu hình chung) áp như KPI Doanh số cũ.
 */
async function dt_pair(db, ctx, pairId) {
    const pair = REVENUE_PAIRS[pairId];
    const { usernames, party_ids } = sale_arrays(ctx);
    if (!usernames.length && !party_ids.length) {
        return {};
    }
    const values = [ctx.start, ctx.end, usernames, party_ids];
    let personClause = '(so.created_by = ANY($3::text[]) OR g.support = ANY($4::int[]))';
    if (ctx.owner != null) {
        values.push(Number(ctx.owner));
        personClause += ` AND g.owner = $${values.length}`;
    }
    let excludeClause = '';
    const codes = ctx.excludeCodes || [];
    if (codes.length) {
        values.push(codes);
        excludeClause = ` AND NOT (COALESCE(g.product_code, '') = ANY($${values.length}::text[]))`;
    }
    const line = 'g.price_discounted * g.quantity * (1 + g.vat / 100)';
    const cols = pair.keys
        .map((k) => `COALESCE(SUM(CASE WHEN ${k.dt} THEN ${line} ELSE 0 END), 0) AS ${k.key}`)
        .join(', ');
    const r = await db.pool.query({
        text: `SELECT ${cols}
               FROM vw_sale_report_combo g
               LEFT JOIN bt_product_category cat ON cat.id = g.product
               JOIN sale_order so ON so.id = g.sale_order_id
               WHERE ${personClause}
                 AND g.order_date >= $1 AND g.order_date <= $2${excludeClause}`,
        values,
    });
    return r.rows[0] || {};
}

/**
 * KPI Doanh số theo MỘT cặp nhóm — mỗi cặp chia TRỌN số tiền thu nên tự nó không trùng, và có
 * thêm dòng "Chưa phân loại" để cộng lại đủ tổng. Rõ ràng hơn loại "Doanh số" 4 rổ (vẫn dùng
 * được, chỉ cần không trộn hai chiều phân loại).
 * Cấu hình assignment.meta.revenue_lines = [{ key, target }] với key thuộc đúng cặp.
 */
async function revenue_pair_metric(db, ctx, pairId) {
    const pair = REVENUE_PAIRS[pairId];
    const allowed = new Set(pair.keys.map((k) => k.key));
    const cfg = ((ctx.assignment && ctx.assignment.meta && ctx.assignment.meta.revenue_lines) || [])
        .filter((c) => allowed.has(c.key));
    const { usernames, party_ids } = sale_arrays(ctx);
    if ((!usernames.length && !party_ids.length) || !cfg.length) {
        return { value: 0, revenue: 0, lines: [] };
    }
    const thu = await collected_pair(db, ctx, pairId);
    const dt = await dt_pair(db, ctx, pairId);
    const labels = Object.fromEntries(pair.keys.map((k) => [k.key, k.label]));
    let value = 0;
    let revenue = 0;
    const lines = cfg.map((c) => {
        const actual = Number(thu[c.key]) || 0;
        const rev = Number(dt[c.key]) || 0;
        const target = Number(c.target) || 0;
        value += actual;
        revenue += rev;
        return {
            key: c.key,
            label: labels[c.key] || c.key,
            target,
            actual,
            revenue: rev,
            pct: target > 0 ? Math.round((actual / target) * 1000) / 10 : 0,
        };
    });
    return { value, revenue, lines };
}

/** KPI "Doanh số Combo/Bậc thang" (cặp 1). */
async function REVENUE_PAIR1(db, ctx) {
    return revenue_pair_metric(db, ctx, 'pair1');
}

/** KPI "Doanh số G20/Phân phối" (cặp 2). */
async function REVENUE_PAIR2(db, ctx) {
    return revenue_pair_metric(db, ctx, 'pair2');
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
    // Kỳ bật loại trừ THỰC THU cho KPI này → buộc chuyển view MỨC SẢN PHẨM (view phiếu không có
    // cột sản phẩm để loại; xem chú thích cùng lý do ở REVENUE_COLLECTED). G20 = thu_c2_g20,
    // Phân phối = thu_c2_phan_phoi + thu_c2_chua_phan_loai (đối xứng khac + chưa phân loại cũ).
    const thuValues = [ct.owner, ctx.start, ctx.end];
    const exCollected = collected_exclude_clause(ctx, thuValues, 'v');
    const r = await db.pool.query({
        text: exCollected
            ? `SELECT COALESCE(SUM(v.thu_c2_g20),0) AS thu_oem,
                      COALESCE(SUM(v.thu_c2_phan_phoi),0) + COALESCE(SUM(v.thu_c2_chua_phan_loai),0) AS thu_khac
               FROM vw_bt_collection_product v
               WHERE v.owner = $1 AND v.effective_date >= $2 AND v.effective_date <= $3${exCollected}`
            : `SELECT COALESCE(SUM(thu_oem),0) AS thu_oem,
                      COALESCE(SUM(thu_khac),0) + COALESCE(SUM(thu_chua_phan_loai),0) AS thu_khac
               FROM vw_bt_collection_detail
               WHERE owner = $1 AND effective_date >= $2 AND effective_date <= $3`,
        values: thuValues,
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

/**
 * KPI "Phát triển thành viên BTNET (VNPOST)" — KH nguồn VNPOST LẦN ĐẦU đạt chuẩn thành viên
 * trong kỳ. Quy ước nguồn (chốt 2026-07-24): mã KH bắt đầu 'VNP' = từ VNPOST (đầu 'KH' = thường).
 * Đạt chuẩn = có đơn thanh toán ĐỦ (payment_status=80, không huỷ) TRONG KỲ gắn NVKD
 * (created_by/support — như CUST_NEW_QUALIFIED), MẶT HÀNG NÀO CŨNG ĐƯỢC.
 * CHỈ đếm lần đầu: loại KH đã từng có đơn trả đủ TRƯỚC KỲ (toàn hệ thống, bất kể ai bán) →
 * không đếm lặp cùng 1 KH qua các tháng.
 *
 * Đổi nghiệp vụ 2026-08-05: BỎ ràng buộc "đơn phải chứa combo". Bỏ ở CẢ HAI vế — nếu chỉ bỏ ở vế
 * trong kỳ mà vế loại trừ vẫn soi combo thì KH mua hàng thường suốt hai năm, chưa từng mua combo,
 * bỗng bị đếm là "phát triển mới". Sau khi bỏ, chuẩn thành viên ở đây trùng với CUST_REPEAT
 * (có đơn trả đủ trước kỳ = đã là thành viên).
 *
 * Đổi nghiệp vụ 2026-08-10: "đạt chuẩn" = đơn PHÁT SINH trong kỳ, XUẤT KHO và THU ĐỦ TIỀN
 * (xem exported_at_sql/paid_at_sql). Vế loại trừ (đã là thành viên trước kỳ) xét theo thời điểm hoàn tất
 * < đầu kỳ, nếu không KH thu đủ tiền tháng 8 vẫn bị coi là thành viên cũ khi xem tháng 7.
 * Đổi 2026-08-13: thu đủ ghi nhận đến MỐC CHỐT +5 ngày sau kỳ (period_cutoff).
 * Đổi 2026-08-27 (chốt user): XUẤT KHO phải TRONG KỲ — ân hạn +5 ngày CHỈ áp cho thanh toán.
 */
async function VNPOST_MEMBER_NEW(db, ctx) {
    const { usernames, party_ids } = sale_arrays(ctx);
    if (!usernames.length && !party_ids.length) {
        return 0;
    }
    const values = [usernames, party_ids, ctx.start, ctx.end, cutoff_of(ctx)];
    const ownerClause = owner_clause(ctx, values, 'o');
    const r = await db.pool.query({
        text: `SELECT COUNT(DISTINCT c.id) AS c
               FROM wh_customer c
               WHERE ${vnpost_member_where(ownerClause)}`,
        values,
    });
    return parseInt(r.rows[0] && r.rows[0].c, 10) || 0;
}

/**
 * Mệnh đề WHERE CHUNG của VNPOST_MEMBER_NEW (đếm) và vnpost_member_details (danh sách) — một
 * nguồn sự thật để số và danh sách không lệch. Alias khách là `c` (wh_customer).
 * Tham số cố định: $1 usernames, $2 party_ids, $3 start, $4 end, $5 cutoff (+ ownerClause nếu có).
 */
function vnpost_member_where(ownerClause) {
    return `c.code ILIKE 'VNP%'
                 AND EXISTS (
                   SELECT 1 FROM sale_order o
                   WHERE o.customer = c.id
                     AND (o.created_by = ANY($1::text[]) OR o.support = ANY($2::int[]))
                     AND ${completed_sql('o')}
                     AND o.created_at >= $3 AND o.created_at <= $4${ownerClause}
                     AND ${exported_at_sql('o')} <= $4
                     AND ${paid_at_sql('o')} < $5
                 )
                 AND NOT ${was_member_sql('c.id', 3)}`;
}

/**
 * KPI "Độ phủ điểm bán Rượu" — số KH THÀNH VIÊN (có đơn HOÀN TẤT TRƯỚC KỲ, toàn hệ thống —
 * cùng quy ước tư cách thành viên với CUST_REPEAT) mà trong kỳ có ÍT NHẤT MỘT ĐƠN mua đủ SL TỐI THIỂU ở
 * ÍT NHẤT MỘT mã SP cấu hình (chốt 2026-07-24).
 * - Đơn trong kỳ (đổi 2026-08-10): chỉ đơn PHÁT SINH trong kỳ, XUẤT KHO TRỌN ĐƠN (status 50/60/61/63/80)
 *   và THU ĐỦ TIỀN (xem exported_at_sql/paid_at_sql). Trước đây lấy mọi đơn đã xác nhận theo ngày TẠO ĐƠN
 *   và không xét thanh toán, nên số lệch báo cáo bán hàng (báo cáo chỉ gồm đơn đã xuất kho, tính
 *   theo ngày chứng từ công nợ). Đơn chưa xuất/chưa thu đủ KHÔNG tính sản lượng, và cũng
 *   không dồn sang kỳ sau. Gắn NVKD (created_by/support) + lọc chủ hàng nếu bản gán có.
 *   Đổi 2026-08-13: thu đủ ghi nhận đến MỐC CHỐT +5 ngày sau kỳ (period_cutoff).
 *   Đổi 2026-08-27 (chốt user): XUẤT KHO phải TRONG KỲ — ân hạn chỉ áp cho thanh toán.
 * - Cấu hình assignment.meta.coverage_lines = [{ product, min_qty, unit }] — unit (res.unit id)
 *   quy đổi min về ĐƠN VỊ CƠ BẢN để so với SUM(l.qty_base); không chọn unit → min coi là base.
 *   min_qty ≤ 0 → dòng cấu hình bị bỏ qua (không ai đạt theo mã đó).
 * - Trả { value, lines }: value = số KH đạt (≥1 mã đủ min); lines = mỗi mã một dòng
 *   { key, label(kèm ngưỡng), target: null, actual: số KH đạt min ở mã đó, pct: null }.
 */
async function RUOU_COVERAGE(db, ctx) {
    const scan = await ruou_coverage_scan(db, ctx);
    if (!scan) {
        return { value: 0, lines: [] };
    }
    const { ids, passedByProduct, passedCustomers, minLabel } = scan;
    // Tên SP để liệt kê cụ thể.
    const prods = await db.getModel('product').search([['id', 'IN', ids]], { fields: ['id', 'code', 'name'] });
    const nameById = {};
    for (const p of prods) {
        nameById[p.id] = p.code ? `${p.code} — ${p.name}` : p.name;
    }
    const lines = ids.map((pid) => ({
        key: `coverage:${pid}`,
        label: `${nameById[pid] || `SP #${pid}`}${minLabel[pid] ? ` (${minLabel[pid]})` : ''}`,
        target: null,
        actual: passedByProduct[pid] || 0,
        pct: null,
    }));
    return { value: passedCustomers.size, lines };
}

/**
 * CHI TIẾT khách hàng đạt "Độ phủ điểm bán" — cùng nguyên văn điều kiện với RUOU_COVERAGE (dùng
 * chung ruou_coverage_scan), chỉ thêm một truy vấn lấy mã/tên khách. Số khách ở đây LUÔN bằng
 * value của hàm đếm.
 */
async function ruou_coverage_details(db, ctx) {
    const scan = await ruou_coverage_scan(db, ctx);
    if (!scan || !scan.passedCustomers.size) {
        return { total: 0, members: [] };
    }
    const total = scan.passedCustomers.size;
    const r = await db.pool.query({
        text: `SELECT c.id, c.code, c.name
               FROM wh_customer c
               WHERE c.id = ANY($1::int[])
               ORDER BY c.code
               LIMIT ${detail_limit(ctx)}`,
        values: [[...scan.passedCustomers]],
    });
    return {
        total,
        limited: total > r.rows.length,
        members: r.rows.map((row) => ({ id: row.id, code: row.code, name: row.name })),
    };
}

/**
 * Phần QUÉT dùng chung của RUOU_COVERAGE (số + breakdown) và ruou_coverage_details (danh sách
 * khách): một truy vấn, một bộ ngưỡng. Trả null khi thiếu NVKD hoặc chưa cấu hình mã SP.
 * → { ids, minBase, minLabel, passedByProduct, passedCustomers:Set<customerId> }
 */
async function ruou_coverage_scan(db, ctx) {
    const cfg = (ctx.assignment && ctx.assignment.meta && ctx.assignment.meta.coverage_lines) || [];
    const { usernames, party_ids } = sale_arrays(ctx);
    const ids = [...new Set(cfg.map((c) => Number(c.product)).filter(Boolean))];
    if ((!usernames.length && !party_ids.length) || !ids.length) {
        return null;
    }
    const values = [usernames, party_ids, ctx.start, ctx.end, ids, cutoff_of(ctx)];
    const ownerClause = owner_clause(ctx, values, 'o');
    // Lượng mua theo TỪNG ĐƠN (KH, mã SP, đơn) — đơn phát sinh trong kỳ HOÀN TẤT trước mốc
    // chốt, chỉ KH đã là thành viên. GROUP BY thêm o.id (chốt user 2026-08-13): ngưỡng SL
    // tối thiểu phải đạt TRONG MỘT ĐƠN, không cộng dồn nhiều đơn nhỏ trong kỳ — 3 đơn mỗi
    // đơn 1 thùng KHÔNG bằng 1 đơn 3 thùng.
    const r = await db.pool.query({
        text: `SELECT o.customer AS customer, l.product AS product, COALESCE(SUM(l.qty_base), 0) AS qty
               FROM sale_order o
               JOIN sale_order_line l ON l.order_id = o.id
               WHERE (o.created_by = ANY($1::text[]) OR o.support = ANY($2::int[]))
                 AND ${completed_sql('o')}
                 AND o.created_at >= $3 AND o.created_at <= $4
                 AND ${exported_at_sql('o')} <= $4
                 AND ${paid_at_sql('o')} < $6
                 AND l.product = ANY($5::int[])${ownerClause}
                 AND ${was_member_sql('o.customer', 3)}
               GROUP BY o.customer, l.product, o.id`,
        values,
    });
    // Ngưỡng tối thiểu từng mã quy về đơn vị cơ bản (res.unit.to_base_quantity).
    const Unit = db.getModel('res.unit');
    const unitIds = [...new Set(cfg.map((c) => Number(c.unit)).filter(Boolean))];
    const unitById = {};
    if (unitIds.length) {
        const units = await Unit.search([['id', 'IN', unitIds]]);
        for (const u of units) {
            unitById[u.id] = u;
        }
    }
    const minBase = {};
    const minLabel = {};
    for (const c of cfg) {
        const pid = Number(c.product);
        const min = Number(c.min_qty) || 0;
        const u = unitById[Number(c.unit)];
        minBase[pid] = u && min > 0 ? Unit.to_base_quantity(u, min) : min;
        minLabel[pid] = min > 0 ? `≥ ${min}${u ? ' ' + (u.display_name || u.name || '') : ''}` : '';
    }
    // KH đạt = có ÍT NHẤT MỘT ĐƠN đủ min ở ≥1 mã; đếm KH đạt theo TỪNG mã cho breakdown.
    // Mỗi dòng là một (KH, mã, ĐƠN) — một KH nhiều đơn đạt vẫn chỉ đếm MỘT lần (Set khử trùng).
    const passedSetByProduct = {};
    const passedCustomers = new Set();
    for (const row of r.rows) {
        const pid = Number(row.product);
        const need = minBase[pid] || 0;
        if (need > 0 && (Number(row.qty) || 0) >= need) {
            if (!passedSetByProduct[pid]) {
                passedSetByProduct[pid] = new Set();
            }
            passedSetByProduct[pid].add(Number(row.customer));
            passedCustomers.add(Number(row.customer));
        }
    }
    const passedByProduct = {};
    for (const pid of Object.keys(passedSetByProduct)) {
        passedByProduct[pid] = passedSetByProduct[pid].size;
    }
    return { ids, minBase, minLabel, passedByProduct, passedCustomers };
}

/**
 * THỰC THU theo DANH MỤC SẢN PHẨM (product.category) — đọc vw_bt_collection_product.
 *
 * View này đã bổ tiền thu xuống TỪNG DÒNG HÀNG (cột product + collected_amount), nên chỉ cần
 * join sang product để lấy category_id rồi cộng — không phải tự dựng lại phép phân bổ như trước.
 * Đổi lại KPI dùng chung nguồn với "Báo cáo đối soát KPI BTNet": số hai bên đối chiếu được, và
 * phiếu trả hàng đã nằm sẵn trong view dưới dạng dòng ÂM nên tự trừ, không cần tính bù tay.
 *
 * - Ngày: `effective_date` của view (ngày phiếu thu; phiếu trả trước lấy ngày chứng từ công nợ).
 * - mode 'include': tiền thu của dòng hàng thuộc danh mục chọn.
 *   mode 'exclude' : phần còn lại. Dòng KHÔNG gắn sản phẩm (phiếu công nợ không có dòng hàng) và
 *   sản phẩm chưa gắn danh mục đều thuộc "phần còn lại" — COALESCE(..., false) lo việc đó.
 * - Gắn NVKD qua đơn của phiếu công nợ (so.created_by/support — cùng quy ước KPI khác);
 *   channelWide bỏ lọc người, chỉ còn phạm vi Chủ hàng.
 */
async function collected_by_categories(db, ctx, { categories, exclude, channelWide }) {
    const ids = [...new Set((categories || []).map(Number).filter(Boolean))];
    if (!ids.length) {
        return 0;
    }
    const values = [];
    let personClause;
    let joinSO = '';
    if (channelWide) {
        // TOÀN KÊNH (giám đốc): KHÔNG lọc người — phạm vi theo Chủ hàng bản gán (owner_clause
        // bên dưới); owner trống = "Tất cả chủ hàng" = toàn hệ thống.
        personClause = 'TRUE';
    } else {
        const { usernames, party_ids } = sale_arrays(ctx);
        if (!usernames.length && !party_ids.length) {
            return 0;
        }
        values.push(usernames, party_ids);
        joinSO = 'JOIN sale_order so ON so.id = v.sale_order_id';
        personClause = '(so.created_by = ANY($1::text[]) OR so.support = ANY($2::int[]))';
    }
    values.push(ctx.start);
    const pStart = `$${values.length}`;
    values.push(ctx.end);
    const pEnd = `$${values.length}`;
    values.push(ids);
    const pIds = `$${values.length}`;
    const ownerClause = owner_clause(ctx, values, 'v');
    // Loại trừ mã SP khỏi THỰC THU (nếu kỳ bật collected cho KPI này).
    const exCollected = collected_exclude_clause(ctx, values, 'v');
    const catClause = exclude ? `NOT ${IN_CAT_TREE}` : IN_CAT_TREE;
    const r = await db.pool.query({
        text: `${category_tree_cte(pIds)}
               SELECT COALESCE(SUM(v.collected_amount), 0) AS thu
               FROM vw_bt_collection_product v
               LEFT JOIN product pr ON pr.id = v.product
               ${joinSO}
               WHERE ${catClause}
                 AND v.effective_date >= ${pStart} AND v.effective_date <= ${pEnd}
                 AND ${personClause}${ownerClause}${exCollected}`,
        values,
    });
    return Number(r.rows[0] && r.rows[0].thu) || 0;
}

/**
 * DOANH SỐ SAU CK (gồm VAT, theo NGÀY CÔNG NỢ) theo DANH MỤC SP — cột THAM KHẢO cạnh thực thu
 * (không dùng tính %). Nguồn vw_sale_report_combo (đã tách combo về SP con → phân loại danh mục
 * chuẩn). exclude=true → phần còn lại, GỒM dòng SP chưa gắn danh mục (COALESCE false).
 */
async function dt_by_categories(db, ctx, { categories, exclude, channelWide }) {
    const ids = [...new Set((categories || []).map(Number).filter(Boolean))];
    if (!ids.length) {
        return 0;
    }
    const values = [];
    let personClause;
    let joinSO = '';
    if (channelWide) {
        personClause = 'TRUE';
    } else {
        const sa = sale_arrays(ctx);
        if (!sa.usernames.length && !sa.party_ids.length) {
            return 0;
        }
        values.push(sa.usernames, sa.party_ids);
        joinSO = 'JOIN sale_order so ON so.id = g.sale_order_id';
        personClause = '(so.created_by = ANY($1::text[]) OR g.support = ANY($2::int[]))';
    }
    values.push(ctx.start);
    const pStart = `$${values.length}`;
    values.push(ctx.end);
    const pEnd = `$${values.length}`;
    values.push(ids);
    const pIds = `$${values.length}`;
    const catClause = exclude ? `NOT ${IN_CAT_TREE}` : IN_CAT_TREE;
    const ownerClause = owner_clause(ctx, values, 'g');
    // Loại trừ mã SP khỏi "Doanh số sau CK" — trước 2026-08 nhánh này QUÊN áp danh sách loại trừ
    // (các KPI theo danh mục làm sau không nối vào), trong khi revenue_from_gt/dt_pair có. Vá lại
    // cho khớp lời hứa trên màn cấu hình ("áp cho mọi NVKD").
    let excludeClause = '';
    const exCodes = ctx.excludeCodes || [];
    if (exCodes.length) {
        values.push(exCodes);
        excludeClause = ` AND NOT (COALESCE(g.product_code, '') = ANY($${values.length}::text[]))`;
    }
    const r = await db.pool.query({
        text: `${category_tree_cte(pIds)}
               SELECT COALESCE(SUM(g.price_discounted * g.quantity * (1 + g.vat / 100)), 0) AS dt
               FROM vw_sale_report_combo g
               LEFT JOIN product pr ON pr.id = g.product
               ${joinSO}
               WHERE ${personClause}
                 AND g.order_date >= ${pStart} AND g.order_date <= ${pEnd}
                 AND ${catClause}${ownerClause}${excludeClause}`,
        values,
    });
    return Number(r.rows[0] && r.rows[0].dt) || 0;
}

/**
 * Chung cho 4 KPI doanh số theo danh mục: value = THỰC THU (mẫu số %), revenue = doanh số
 * sau CK (tham khảo). ctx.owner (chủ hàng bản gán) áp cho CẢ 2 vế; channelWide bỏ lọc người.
 */
async function revenue_category_pair(db, ctx, opts) {
    const value = await collected_by_categories(db, ctx, opts);
    const revenue = await dt_by_categories(db, ctx, opts);
    return { value, revenue, lines: [] };
}

/** KPI "Doanh số Rượu - Nước" (NVKD) — thực thu phần thuộc DANH MỤC SP chọn (meta.categories). */
async function RUOU_NUOC_REVENUE(db, ctx) {
    const cfg = (ctx.assignment && ctx.assignment.meta && ctx.assignment.meta.categories) || [];
    return revenue_category_pair(db, ctx, { categories: cfg, exclude: false });
}

/** KPI "Doanh số Nhóm 3" (NVKD) — thực thu PHẦN CÒN LẠI sau loại trừ danh mục (meta.exclude_categories). */
async function NHOM3_REVENUE(db, ctx) {
    const cfg = (ctx.assignment && ctx.assignment.meta && ctx.assignment.meta.exclude_categories) || [];
    return revenue_category_pair(db, ctx, { categories: cfg, exclude: true });
}

/**
 * KPI GĐ "Chỉ tiêu toàn kênh" — MỘT KPI gồm 3 thành phần, % TÁCH RIÊNG từng dòng
 * (chốt 2026-07-24), tính TOÀN KÊNH (không lọc người; phạm vi theo Chủ hàng bản gán):
 *   1. cat    — doanh thu theo danh mục SP chọn (tự động, thực thu phân bổ theo danh mục)
 *   2. rest   — doanh thu phần còn lại sau khi trừ danh mục trên (tự động)
 *   3. vnpost — doanh thu VNPOST (NHẬP TAY: meta.gd.vnpost_actual, cập nhật ở màn Gán)
 * Cấu hình assignment.meta.gd = { categories: [], targets: { cat, rest, vnpost }, vnpost_actual }.
 * value = tổng thực thu 3 dòng (mẫu số % tổng); revenue = tổng doanh số sau CK (cat + rest);
 * lines = breakdown 3 dòng { key, label, target, actual, revenue?, pct } — % riêng từng dòng.
 */
async function GD_CHANNEL_REVENUE(db, ctx) {
    const gd = (ctx.assignment && ctx.assignment.meta && ctx.assignment.meta.gd) || {};
    const cats = Array.isArray(gd.categories) ? gd.categories : [];
    if (!cats.length) {
        return { value: 0, revenue: 0, lines: [] };
    }
    const t = gd.targets || {};
    const catThu = await collected_by_categories(db, ctx, { categories: cats, exclude: false, channelWide: true });
    const restThu = await collected_by_categories(db, ctx, { categories: cats, exclude: true, channelWide: true });
    const catDt = await dt_by_categories(db, ctx, { categories: cats, exclude: false, channelWide: true });
    const restDt = await dt_by_categories(db, ctx, { categories: cats, exclude: true, channelWide: true });
    const vnpost = gd.vnpost_actual === '' || gd.vnpost_actual == null ? null : (Number(gd.vnpost_actual) || 0);
    const tgt = (k) => Number(t[k]) || 0;
    const pct = (a, tg) => (tg > 0 && a != null ? Math.round((a / tg) * 1000) / 10 : null);
    const lines = [
        { key: 'cat', label: 'Doanh thu theo danh mục SP', target: tgt('cat'), actual: catThu, revenue: catDt, pct: pct(catThu, tgt('cat')) },
        { key: 'rest', label: 'Doanh thu phần còn lại', target: tgt('rest'), actual: restThu, revenue: restDt, pct: pct(restThu, tgt('rest')) },
        { key: 'vnpost', label: 'Doanh thu VNPOST (nhập tay)', target: tgt('vnpost'), actual: vnpost, revenue: null, pct: pct(vnpost, tgt('vnpost')) },
    ];
    return { value: catThu + restThu + (vnpost || 0), revenue: catDt + restDt, lines };
}

/**
 * DÒNG NHẬP TAY nằm trong KPI nguồn 'auto' (KPI kết hợp tay + máy). Số này hệ thống không tính
 * được, quản lý gõ vào rồi engine cộng chung với các dòng tự động. Nó là CẤU HÌNH BẢN GÁN
 * (kpi_assignment.meta) chứ không phải kpi_actual — nên sửa được ở cả màn Gán KPI lẫn màn Nhập
 * thực đạt, và KHÔNG bị "Tính tự động" đạp mất.
 *
 * path = vị trí giá trị trong meta; target_path = ô chỉ tiêu tương ứng (chỉ để hiển thị).
 */
const MANUAL_LINES = {
    GD_CHANNEL_REVENUE: [
        { key: 'vnpost', label: 'Doanh thu VNPOST', path: ['gd', 'vnpost_actual'], target_path: ['gd', 'targets', 'vnpost'] },
    ],
};

/** Đọc một giá trị lồng trong meta theo path (không có → null). */
function meta_at(meta, path) {
    let cur = meta;
    for (const k of path || []) {
        if (cur == null || typeof cur !== 'object') {
            return null;
        }
        cur = cur[k];
    }
    return cur === undefined || cur === '' ? null : cur;
}

/** Gán một giá trị lồng trong meta theo path (tạo nhánh trung gian nếu thiếu). Trả về meta. */
function set_meta_at(meta, path, value) {
    const out = meta && typeof meta === 'object' ? meta : {};
    let cur = out;
    for (let i = 0; i < path.length - 1; i += 1) {
        const k = path[i];
        if (cur[k] == null || typeof cur[k] !== 'object') {
            cur[k] = {};
        }
        cur = cur[k];
    }
    cur[path[path.length - 1]] = value;
    return out;
}

// Danh sách chi tiết trả tối đa bấy nhiêu dòng (AI-R19: max 200) — kèm tổng thật để UI ghi chú.
const MEMBER_DETAIL_LIMIT = 200;

/**
 * LIMIT hiệu lực của danh sách chi tiết: mặc định 200 (AI-R19 — màn hình nạp khi bấm),
 * caller xuất FILE truyền ctx.limit lớn hơn (ép về số nguyên dương — chuỗi lạ không lọt SQL).
 */
function detail_limit(ctx) {
    const n = Math.floor(Number(ctx && ctx.limit));
    return Number.isFinite(n) && n > 0 ? n : MEMBER_DETAIL_LIMIT;
}

/**
 * CHI TIẾT thành viên của "KH mua lại" / "Thành viên mua lại (Nhóm 3)" — dùng CHUNG thân truy vấn
 * cust_repeat_rows() với CUST_REPEAT, chỉ khác SELECT danh sách khách thay vì COUNT. Không chép
 * lại điều kiện ở đây: hai truy vấn lệch nhau là danh sách không khớp con số.
 */
async function cust_repeat_details(db, ctx) {
    const { usernames, party_ids } = sale_arrays(ctx);
    if (!usernames.length && !party_ids.length) {
        return { total: 0, members: [] };
    }
    const values = [usernames, party_ids, ctx.start, ctx.end, cutoff_of(ctx)];
    const ownerClause = owner_clause(ctx, values, 'o');
    const r = await db.pool.query({
        text: `SELECT c.id, c.code, c.name, COUNT(*) OVER () AS total
               FROM (${cust_repeat_rows(ownerClause)}) t
               JOIN wh_customer c ON c.id = t.customer
               ORDER BY c.code
               LIMIT ${detail_limit(ctx)}`,
        values,
    });
    const total = r.rows.length ? Number(r.rows[0].total) : 0;
    return {
        total,
        limited: total > r.rows.length,
        members: r.rows.map((row) => ({ id: row.id, code: row.code, name: row.name })),
    };
}

/** CHI TIẾT thành viên của VNPOST_MEMBER_NEW — dùng CHUNG mệnh đề WHERE với hàm đếm (xem trên). */
async function vnpost_member_details(db, ctx) {
    const { usernames, party_ids } = sale_arrays(ctx);
    if (!usernames.length && !party_ids.length) {
        return { total: 0, members: [] };
    }
    const values = [usernames, party_ids, ctx.start, ctx.end, cutoff_of(ctx)];
    const ownerClause = owner_clause(ctx, values, 'o');
    const r = await db.pool.query({
        text: `SELECT c.id, c.code, c.name, COUNT(*) OVER () AS total
               FROM wh_customer c
               WHERE ${vnpost_member_where(ownerClause)}
               ORDER BY c.code
               LIMIT ${detail_limit(ctx)}`,
        values,
    });
    const total = r.rows.length ? Number(r.rows[0].total) : 0;
    return {
        total,
        limited: total > r.rows.length,
        members: r.rows.map((row) => ({ id: row.id, code: row.code, name: row.name })),
    };
}

/** KPI đếm thành viên nào có "Xem chi tiết khách hàng" ở màn Kết quả. */
const MEMBER_DETAILS = {
    CUST_REPEAT: cust_repeat_details,
    NHOM3_CUST_REPEAT: cust_repeat_details,
    VNPOST_MEMBER_NEW: vnpost_member_details,
    // Độ phủ điểm bán: "thành viên" ở đây là ĐIỂM BÁN đã đạt ngưỡng SL ở ≥1 mã cấu hình.
    RUOU_COVERAGE: ruou_coverage_details,
};

const METRICS = {
    CUST_REPEAT,
    COMBO_KEY,
    // Bốn rổ trong một bảng. Dùng key CÙNG một chiều (Combo+Bậc thang, hoặc G20+Phân phối) thì
    // đúng — đây là cách đa số bản gán thực tế đang dùng. Chỉ khi TRỘN hai chiều mới cộng trùng
    // tiền; màn Gán cảnh báo đúng lúc đó. Hai KPI cặp bên dưới là lựa chọn rõ ràng hơn cho bản mới.
    REVENUE_COLLECTED,
    REVENUE_PAIR1,
    REVENUE_PAIR2,
    CHANNEL_REVENUE,
    VNPOST_MEMBER_NEW,
    RUOU_COVERAGE,
    RUOU_NUOC_REVENUE,
    NHOM3_REVENUE,
    GD_CHANNEL_REVENUE,
    // "Thành viên mua lại (Nhóm 3)" — cùng logic CUST_REPEAT (chốt 2026-07-24):
    // thành viên cũ (đơn hoàn tất trước kỳ) + đơn ĐẦU TIÊN của kỳ xuất kho + thu đủ trước mốc chốt.
    NHOM3_CUST_REPEAT: CUST_REPEAT,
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
 * Đọc CONFIG loại trừ mã SP MỘT LẦN cho một kỳ (xem lib/settings.js — bản riêng của kỳ thay thế
 * hẳn bản mặc định). Dùng ở màn Kết quả để nạp trước, truyền xuống compute → tránh đọc
 * res.setting lặp mỗi assignment. Thiếu/lỗi setting → không loại trừ.
 */
async function read_exclude_config(db, period) {
    return settings.read_exclude_config(db, period);
}

/** Bản cũ (chỉ mảng mã vế Doanh số sau CK, mặc định chung) — giữ cho chỗ gọi/test cũ. */
async function read_exclude_codes(db) {
    const cfg = await settings.read_exclude_config(db, null);
    return cfg.revenue !== false ? cfg.codes : [];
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
async function build_sale_context(db, { definition, assignment, salemanId, excludeCodes: excludeCodesIn, preload }) {
    // `preload` (tuỳ chọn) — caller tính nhiều assignment một lượt nạp sẵn dùng chung, tránh
    // lặp 2 truy vấn/dòng (tài khoản + chức vụ tường minh) và lặp truy vấn đội của cùng 1 GSBH.
    // Không truyền preload thì hành vi y như cũ (tự tra từng cái).
    const pre = preload || {};
    const acc = (pre.accounts && pre.accounts[salemanId])
        || await db.getModel('user').first([['id', '=', salemanId]], { fields: ['id', 'username', 'party_id'] });
    if (!acc) {
        return null;
    }
    const owner = assignment && assignment.owner != null ? assignment.owner : null;
    const explicit = pre.explicitRoles || await roles.explicit_map(db, [salemanId]);
    const role = explicit[salemanId] || roles.derive([{ definition }]);
    let accounts = [acc];
    if (role === 'GSBH') {
        // Một GSBH thường có nhiều assignment trong cùng lần xem → đội chỉ cần tra 1 lần.
        const key = `${salemanId}|${owner == null ? '' : owner}`;
        let team = pre.teamCache && pre.teamCache.get(key);
        if (!team) {
            team = await team_accounts(db, { gsbh: acc, owner });
            if (pre.teamCache) {
                pre.teamCache.set(key, team);
            }
        }
        accounts = accounts.concat(team);
    }
    // Cấu hình loại trừ mã SP (theo KỲ của bản gán + phạm vi KPI — xem lib/settings.js).
    // Caller có thể nạp sẵn 1 lần/kỳ (excludeCfg object); tương thích cũ: truyền mảng mã
    // → hiểu là "chỉ Doanh số sau CK, mọi KPI" (đúng hành vi trước đợt loại-trừ-theo-kỳ).
    let cfg;
    if (Array.isArray(excludeCodesIn)) {
        cfg = { codes: excludeCodesIn, revenue: true, collected: false, kpis: null };
    } else if (excludeCodesIn && typeof excludeCodesIn === 'object') {
        cfg = excludeCodesIn;
    } else {
        cfg = await settings.read_exclude_config(db, assignment && assignment.period);
    }
    const applies = settings.exclude_applies_to(cfg, definition && definition.code);
    return {
        acc,
        role,
        owner,
        // Hai vế loại trừ tách riêng: excludeCodes = vế "Doanh số sau CK" (cột tham khảo,
        // hành vi có từ trước); excludeCollected = vế "Thực thu kế toán" (ĐỔI mẫu số %,
        // chỉ khi cấu hình bật collected cho KPI này).
        excludeCodes: applies && cfg.revenue !== false ? (cfg.codes || []) : [],
        excludeCollected: applies && cfg.collected === true ? (cfg.codes || []) : [],
        usernames: accounts.map((a) => a.username).filter((v) => v != null),
        party_ids: accounts.map((a) => a.party_id).filter((v) => v != null),
        salemanIds: accounts.map((a) => a.id).filter((v) => v != null),
    };
}

/**
 * Tính thực đạt tự động cho 1 assignment. Trả null nếu loại KPI chưa có hàm tự động.
 * GSBH (role) → cuộn trên tập đơn {GSBH + đội NVKD cùng chủ hàng} (Cách B).
 */
async function compute(db, { definition, assignment, salemanId, start, end, excludeCodes, preload }) {
    if (!definition || !definition.code || !METRICS[definition.code]) {
        return null;
    }
    const sc = await build_sale_context(db, { definition, assignment, salemanId, excludeCodes, preload });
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
        excludeCollected: sc.excludeCollected,
        assignment,
        start,
        end,
        // Mốc chốt sự kiện giao/thu đủ của KPI thành viên — theo KỲ bản gán (không theo cửa sổ
        // Từ/Đến ngày đang xem): thiếu kỳ (gọi lẻ trong test) → cuối cửa sổ, giữ hành vi cũ.
        cutoff: assignment && assignment.period ? period_cutoff(assignment.period) : end,
    });
}

/**
 * DANH SÁCH thành viên đã đếm của 1 assignment (KPI đếm khách — xem MEMBER_DETAILS). Trả null
 * nếu loại KPI không hỗ trợ. Dùng CHUNG build_sale_context với compute → GSBH cuộn cả đội,
 * chủ hàng bản gán áp y hệt: danh sách luôn khớp con số trên màn Kết quả.
 */
async function member_details(db, { definition, assignment, salemanId, start, end, limit }) {
    if (!definition || !definition.code || !MEMBER_DETAILS[definition.code]) {
        return null;
    }
    const sc = await build_sale_context(db, { definition, assignment, salemanId });
    if (!sc) {
        return { total: 0, members: [] };
    }
    return MEMBER_DETAILS[definition.code](db, {
        salemanId,
        usernames: sc.usernames,
        party_ids: sc.party_ids,
        salemanIds: sc.salemanIds,
        owner: sc.owner,
        assignment,
        start,
        end,
        limit, // xuất file truyền limit lớn; màn hình bỏ trống → 200 (xem detail_limit)
        // Cùng mốc chốt với compute() — danh sách phải khớp con số trên màn Kết quả.
        cutoff: assignment && assignment.period ? period_cutoff(assignment.period) : end,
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

module.exports = {
    METRICS, compute, REFERENCES, REFERENCE_META, reference, period_range, REVENUE_LABELS,
    period_cutoff, RESULT_GRACE_DAYS,
    read_exclude_codes, read_exclude_config,
    MANUAL_LINES, meta_at, set_meta_at,
    MEMBER_DETAILS, member_details,
};
