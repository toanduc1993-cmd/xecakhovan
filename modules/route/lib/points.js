/**
 * Màn "Quản lý điểm bán" (DMS) — logic thuần ghép 16 cột từ wh.customer + res.address +
 * nhóm KH + tuyến + rt_customer_ext. DB query nằm ở model rt.customer.ext.points.
 */

const STATUS_LABELS = { active: 'Đang hoạt động', inactive: 'Ngừng hoạt động' };

/** Mã trạng thái → nhãn hiển thị (giữ nguyên nếu lạ). */
function statusLabel(s) {
    if (!s) return '';
    return STATUS_LABELS[s] || s;
}

/** 16 cột theo khach_hang.xlsx (đã bỏ Hạn mức công nợ / Loại+Hình thức thanh toán). */
const POINT_COLUMNS = [
    'Mã KH', 'Khách hàng', 'Nhóm KH', 'Loại KH', 'Trạng thái',
    'Phường/Xã', 'Quận/Huyện', 'Tỉnh/Thành phố', 'Địa chỉ', 'Địa chỉ giao hàng',
    'Khu vực', 'Người liên hệ', 'Chức vụ', 'SĐT', 'Email', 'Mã tuyến',
];

/**
 * @param {object[]} customers wh.customer (join address.* qua includes)
 * @param {object} ctx
 *   - extByCustomer {custId: rt_customer_ext record}
 *   - groupsByCustomer {custId: 'Nhóm A, Nhóm B'}
 *   - routesByCustomer {custId: 'TUYEN1, TUYEN2'}
 * @returns {object[]} mỗi dòng có 16 cột hiển thị + `customer` (id) + `_ext` (giá trị thô để sửa)
 */
function buildPointRows(customers, ctx = {}) {
    const extBy = ctx.extByCustomer || {};
    const grpBy = ctx.groupsByCustomer || {};
    const rtBy = ctx.routesByCustomer || {};
    return (customers || []).map((c) => {
        const ext = extBy[c.id] || {};
        return {
            customer: c.id,
            'Mã KH': c.code || '',
            'Khách hàng': c.name || '',
            'Nhóm KH': grpBy[c.id] || '',
            'Loại KH': ext.customer_type || '',
            'Trạng thái': statusLabel(ext.status),
            'Phường/Xã': c.address_ward || '',
            'Quận/Huyện': c.address_district || '',
            'Tỉnh/Thành phố': c.address_province || '',
            'Địa chỉ': c.address_line1 || c.address_raw || '',
            'Địa chỉ giao hàng': ext.delivery_address || '',
            'Khu vực': ext.area || '',
            'Người liên hệ': ext.contact_name || '',
            'Chức vụ': ext.contact_title || '',
            'SĐT': c.contact_number || '',
            'Email': c.email || '',
            'Mã tuyến': rtBy[c.id] || '',
            _ext: {
                customer_type: ext.customer_type || '',
                status: ext.status || 'active',
                delivery_address: ext.delivery_address || '',
                area: ext.area || '',
                contact_name: ext.contact_name || '',
                contact_title: ext.contact_title || '',
            },
        };
    });
}

module.exports = { POINT_COLUMNS, buildPointRows, statusLabel };
