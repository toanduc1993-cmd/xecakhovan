/**
 * Settings module kpi (§8 docs/kpi-module-design.md). Sau khi rút gọn KPI NVKD,
 * đánh giá chỉ còn % đạt (đã bỏ kpi.score_cap / kpi.overall_grade_scale).
 *
 * kpi.revenue.exclude_codes — cấu hình LOẠI TRỪ MÃ SẢN PHẨM khỏi KPI doanh số.
 * KHÔNG seed ở đây — quản lý TRONG module KPI (màn Danh mục, quyền kpi_manage) qua
 * controller.exclude_codes_get/set; res.setting tạo khi lưu lần đầu.
 *
 * Từ 2026-08 cấu hình nâng cấp (đợt "loại trừ theo kỳ"):
 * - Theo KỲ: khoá `kpi.revenue.exclude_codes.<YYYY-MM>`; kỳ có bản riêng thì DÙNG THAY THẾ HẲN
 *   bản mặc định chung (không cộng dồn — cộng dồn thì không có cách bỏ bớt 1 mã cho riêng 1 kỳ).
 * - Giá trị JSON: { codes, revenue, collected, kpis }.
 *     codes     : chuỗi mã SP (phẩy/xuống dòng ngăn).
 *     revenue   : áp cột "Doanh số sau CK" (mặc định true — hành vi cũ).
 *     collected : áp "Thực thu kế toán" (mẫu số %) — mặc định false vì ĐỔI % đạt.
 *     kpis      : null = mọi KPI doanh số; hoặc mảng code KPI được áp (vd ['REVENUE_PAIR1']).
 * - Giá trị CŨ dạng chuỗi trơn vẫn đọc được: hiểu là { codes, revenue: true, collected: false,
 *   kpis: null } — không phải dọn dữ liệu.
 *
 * Lưu ý vận hành: báo cáo đối soát của Dashboard tách "Tính KPI / Không tính KPI" theo cờ
 * bt_product_category.is_kpi (độc lập với danh sách này). Loại trừ THỰC THU dài hạn thì nên gán
 * is_kpi=false song song để hai màn kể cùng một chuyện.
 */
const DEFAULT_SETTINGS = [
    // Lịch job tính sẵn kết quả KPI (scheduler.js) — cron 5 trường, giờ Việt Nam.
    // Đổi giá trị thì restart server để BullMQ nhận lịch mới.
    { id: 'kpi.scheduler.cron', name: 'Lịch tính kết quả KPI tự động (cron)', datatype: 'string', _value: '0 2 * * *' },
];

const EXCLUDE_KEY = 'kpi.revenue.exclude_codes';

/** Khoá setting của danh sách loại trừ: theo kỳ (YYYY-MM) hoặc mặc định chung. */
function exclude_key(period) {
    return period ? `${EXCLUDE_KEY}.${period}` : EXCLUDE_KEY;
}

/** Parse chuỗi setting mã loại trừ → mảng mã (bỏ trống, trim, tách bởi , ; xuống dòng khoảng trắng). */
function parse_exclude_codes(value) {
    if (!value) {
        return [];
    }
    return String(value)
        .split(/[,;\n\r\s]+/)
        .map((s) => s.trim())
        .filter(Boolean);
}

/**
 * Parse GIÁ TRỊ setting (JSON mới hoặc chuỗi trơn cũ) → config chuẩn hoá
 * { codes: [], codes_raw: '', revenue, collected, kpis } — null nếu giá trị rỗng.
 */
function parse_exclude_config(value) {
    const s = value == null ? '' : String(value).trim();
    if (!s) {
        return null;
    }
    let obj = null;
    if (s.startsWith('{')) {
        try {
            obj = JSON.parse(s);
        } catch (e) { /* JSON hỏng → coi như chuỗi mã trơn (không làm vỡ màn Kết quả) */ }
    }
    if (!obj || typeof obj !== 'object') {
        obj = { codes: s, revenue: true, collected: false, kpis: null };
    }
    const raw = typeof obj.codes === 'string' ? obj.codes : '';
    return {
        codes: parse_exclude_codes(raw),
        codes_raw: raw,
        revenue: obj.revenue !== false,
        collected: obj.collected === true,
        kpis: Array.isArray(obj.kpis) && obj.kpis.length ? obj.kpis.map(String) : null,
    };
}

/** Config "không loại trừ gì" — dùng khi chưa cấu hình hoặc setting lỗi. */
function empty_exclude_config() {
    return { codes: [], codes_raw: '', revenue: true, collected: false, kpis: null, source: 'none' };
}

/**
 * Đọc config loại trừ HIỆU LỰC cho một kỳ: bản riêng của kỳ (nếu có) THAY THẾ HẲN bản mặc định.
 * Trả kèm `source`: 'period' | 'default' | 'none'. Lỗi đọc setting → không loại trừ (an toàn).
 */
async function read_exclude_config(db, period) {
    try {
        const Setting = db.getModel('res.setting');
        if (period) {
            const own = parse_exclude_config(await Setting.readStr(exclude_key(period)));
            if (own) {
                return Object.assign(own, { source: 'period' });
            }
        }
        const def = parse_exclude_config(await Setting.readStr(EXCLUDE_KEY));
        if (def) {
            return Object.assign(def, { source: 'default' });
        }
    } catch (e) { /* setting chưa có/lỗi → không loại trừ */ }
    return empty_exclude_config();
}

/** Config có áp cho loại KPI này không (kpis null = mọi KPI doanh số). */
function exclude_applies_to(cfg, kpiCode) {
    if (!cfg) {
        return false;
    }
    return !cfg.kpis || cfg.kpis.includes(kpiCode);
}

module.exports = {
    DEFAULT_SETTINGS, EXCLUDE_KEY, exclude_key,
    parse_exclude_codes, parse_exclude_config, empty_exclude_config,
    read_exclude_config, exclude_applies_to,
};
