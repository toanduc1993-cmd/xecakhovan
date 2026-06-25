/**
 * Settings module kpi (§8 docs/kpi-module-design.md). Sau khi rút gọn KPI NVKD,
 * không còn setting nào (đã bỏ kpi.score_cap và kpi.overall_grade_scale — đánh giá
 * chỉ còn % đạt). Giữ DEFAULT_SETTINGS = [] để install() chạy không lỗi và dễ thêm
 * lại sau này.
 */
const DEFAULT_SETTINGS = [];

module.exports = { DEFAULT_SETTINGS };
