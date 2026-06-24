/**
 * Phân quyền module "Chỉ tiêu & KPI" (kpi).
 *
 * ID mỗi quyền phải duy nhất trong toàn hệ thống nên được prefix bằng `kpi_`.
 * `text` dùng để hiển thị trong bảng phân quyền. Các constant được tham chiếu
 * trong models/* qua `permissions()` để map method → quyền yêu cầu.
 */
const arr = {
    VIEW:   { text: 'Truy cập Chỉ tiêu & KPI',                      id: 'kpi_view' },
    MANAGE: { text: 'Quản trị KPI (cấu hình, nhập/khoá thực đạt)',  id: 'kpi_manage' },
};

module.exports = arr;
