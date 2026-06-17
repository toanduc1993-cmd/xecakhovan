/**
 * Màn "Quản lý điểm bán" (DMS) — logic thuần ghép cột từ wh.customer + res.address +
 * nhóm KH + tuyến + rt_customer_ext + lần thăm gần nhất. DB query nằm ở model rt.customer.ext.points.
 */

const moment = require('moment');

const STATUS_LABELS = { active: 'Đang hoạt động', inactive: 'Ngừng hoạt động' };

/** Mã trạng thái → nhãn hiển thị (giữ nguyên nếu lạ). */
function statusLabel(s) {
    if (!s) return '';
    return STATUS_LABELS[s] || s;
}

/** Datetime → chuỗi giờ VN (UTC+7). Rỗng/không hợp lệ → ''. */
function formatVN(dt) {
    if (!dt) return '';
    const m = moment(dt);
    return m.isValid() ? m.utcOffset(7).format('DD/MM/YYYY HH:mm:ss') : '';
}

/** Toạ độ → 'lat, lng' (6 chữ số thập phân) hoặc '' nếu thiếu. */
function formatLatLng(lat, lng) {
    if (lat == null || lng == null || lat === '' || lng === '') return '';
    const a = Number(lat); const b = Number(lng);
    if (Number.isNaN(a) || Number.isNaN(b)) return '';
    return `${a.toFixed(6)}, ${b.toFixed(6)}`;
}

/** Cột theo khach_hang.xlsx (bỏ công nợ/thanh toán) + #9 lịch sử + #11 viếng thăm/định vị. */
const POINT_COLUMNS = [
    'Mã KH', 'Khách hàng', 'Nhóm KH', 'Loại KH', 'Trạng thái',
    'Phường/Xã', 'Quận/Huyện', 'Tỉnh/Thành phố', 'Địa chỉ', 'Địa chỉ giao hàng',
    'Khu vực', 'Người liên hệ', 'Chức vụ', 'SĐT', 'Email', 'Mã tuyến',
    'Lần thăm gần nhất', 'Định vị', 'Ngày tạo', 'Cập nhật', 'Người cập nhật',
];

/**
 * @param {object[]} customers wh.customer (join address.* qua includes)
 * @param {object} ctx
 *   - extByCustomer {custId: rt_customer_ext record}
 *   - groupsByCustomer {custId: 'Nhóm A, Nhóm B'}
 *   - routesByCustomer {custId: 'TUYEN1, TUYEN2'}
 *   - lastVisitByCustomer {custId: checkin_at} — lần check-in gần nhất (MAX) theo KH (#11)
 * @returns {object[]} mỗi dòng có các cột hiển thị + `customer` (id) + `_ext` (giá trị thô để sửa)
 */
function buildPointRows(customers, ctx = {}) {
    const extBy = ctx.extByCustomer || {};
    const grpBy = ctx.groupsByCustomer || {};
    const rtBy = ctx.routesByCustomer || {};
    const lastVisitBy = ctx.lastVisitByCustomer || {};
    return (customers || []).map((c) => {
        const ext = extBy[c.id] || {};
        const lastVisit = lastVisitBy[c.id];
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
            // #11 — viếng thăm gần nhất + định vị (toạ độ điểm bán từ res.address)
            'Lần thăm gần nhất': lastVisit ? formatVN(lastVisit) : 'Chưa thăm',
            'Định vị': formatLatLng(c.address_lat, c.address_lng),
            // #9 — lịch sử tạo/sửa. 'Người cập nhật': wh.customer chưa có updated_by, sys.log nặng → '—'.
            'Ngày tạo': formatVN(c.created_at),
            'Cập nhật': formatVN(c.updated_at),
            'Người cập nhật': '—',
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

module.exports = { POINT_COLUMNS, buildPointRows, statusLabel, formatVN, formatLatLng };
