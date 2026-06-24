/**
 * Settings module kpi (§8 docs/kpi-module-design.md) — default đăng ký vào
 * res.setting (category 'kpi') trong install(); ghi với write_only nên giá trị
 * người dùng đã chỉnh KHÔNG bị ghi đè. Đọc qua res.setting.read_to_object('kpi').
 */
const { DEFAULT_GRADE_SCALE, DEFAULT_SCORE_CAP } = require('./kpi_eval');

const DEFAULT_SETTINGS = [
    {
        id: 'kpi.score_cap',
        name: 'Trần % một KPI khi tính điểm tổng',
        datatype: 'number',
        _value: String(DEFAULT_SCORE_CAP),
    },
    {
        id: 'kpi.overall_grade_scale',
        name: 'Thang xếp loại tổng (json, format grade_scale)',
        datatype: 'json',
        _value: JSON.stringify(DEFAULT_GRADE_SCALE),
    },
];

module.exports = { DEFAULT_SETTINGS };
