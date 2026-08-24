/**
 * Phân quyền của module SSO. ID phải duy nhất toàn hệ thống → prefix `sso_`.
 *
 * Lưu ý phân biệt với `sso_client.required_permission`: cột đó trỏ tới permission BẤT KỲ
 * trong hệ thống (vd `kpi_view`), là điều kiện để user được đăng nhập vào một app RP cụ thể.
 * Các permission dưới đây chỉ dùng cho màn quản trị SSO trên web lilog.
 */
const arr = {
    MANAGE_CLIENT: { text: 'Quản lý ứng dụng SSO', id: 'sso_manage_client' },
    VIEW_CLIENT: { text: 'Xem ứng dụng SSO', id: 'sso_view_client' },
};

module.exports = arr;
