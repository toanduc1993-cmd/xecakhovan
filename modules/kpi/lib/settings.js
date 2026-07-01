/**
 * Settings module kpi (§8 docs/kpi-module-design.md). Sau khi rút gọn KPI NVKD,
 * đánh giá chỉ còn % đạt (đã bỏ kpi.score_cap / kpi.overall_grade_scale).
 *
 * kpi.revenue.exclude_codes — danh sách MÃ SẢN PHẨM (phẩy/xuống dòng ngăn) KHÔNG tính
 * vào cột "Doanh số sau CK". Admin set 1 lần trong Cấu hình hệ thống, áp cho mọi NVKD.
 */
const DEFAULT_SETTINGS = [
    {
        id: 'kpi.revenue.exclude_codes',
        name: 'Mã SP loại trừ khỏi Doanh số sau CK',
        datatype: 'string',
        _value: '',
    },
];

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
