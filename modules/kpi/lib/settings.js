/**
 * Settings module kpi (§8 docs/kpi-module-design.md). Sau khi rút gọn KPI NVKD,
 * đánh giá chỉ còn % đạt (đã bỏ kpi.score_cap / kpi.overall_grade_scale).
 *
 * kpi.revenue.exclude_codes — danh sách MÃ SẢN PHẨM (phẩy/xuống dòng ngăn) KHÔNG tính vào
 * cột "Doanh số sau CK". KHÔNG seed ở đây — quản lý TRONG module KPI (màn Danh mục, quyền
 * kpi_manage) qua controller.exclude_codes_get/set; res.setting tạo khi lưu lần đầu.
 * auto_metrics đọc bằng readStr (thiếu → [] = không loại trừ).
 */
const DEFAULT_SETTINGS = [];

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

module.exports = { DEFAULT_SETTINGS, parse_exclude_codes };
