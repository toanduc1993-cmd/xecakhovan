/**
 * lib/import_points.js — Parse + map dữ liệu backup DMS (khach_hang.xlsx) → điểm bán.
 *
 * THUẦN (không DB): map header Excel → field; chuẩn hoá trạng thái + tên hành chính.
 * Phần resolve ward_id + ghi DB nằm ở rt.customer.ext.import_points (DB-aware).
 *
 * Scope (đã chốt với user): CHỈ điểm bán. Trùng Mã KH → bỏ qua. Bỏ cột "Nhóm khách hàng"
 * và "Mã tuyến". 3 cột Hạn mức công nợ / Loại thanh toán / Hình thức thanh toán → lưu meta.
 */

/** Header Excel DMS → key nội bộ. Cột không có trong map (Nhóm KH, Mã tuyến) bị bỏ qua. */
const HEADER_MAP = {
    'Mã khách hàng': 'code',
    'Khách hàng': 'name',
    'Loại khách hàng': 'customer_type',
    'Trạng thái': 'status_text',
    'Hạn mức công nợ': 'credit_limit',
    'Loại thanh toán': 'payment_type',
    'Hình thức thanh toán': 'payment_method',
    'Phường/Xã': 'ward',
    'Quận/Huyện': 'district',
    'Tỉnh/Thành phố': 'province',
    'Địa chỉ': 'line1',
    'Địa chỉ giao hàng': 'delivery_address',
    'Khu vực': 'area',
    'Người liên hệ': 'contact_name',
    'Chức vụ': 'contact_title',
    'SĐT': 'contact_number',
    'Email': 'email',
    // Toạ độ (tuỳ chọn) — có thì dùng thẳng, khỏi geocode; nhận cả 2 kiểu tên cột.
    'Lat': 'lat',
    'Lng': 'lng',
    'Vĩ độ': 'lat',
    'Kinh độ': 'lng',
    // C2 — import ở màn VNPOST: mã đơn vị VNPOST 6 số (khoá ghép tồn btcom26) → rt_customer_ext.external_code
    'Mã điểm VNPOST': 'external_code',
};

/** Trạng thái DMS → mã rt_customer_ext.status. Mặc định 'active'. */
const STATUS_MAP = {
    'đang hoạt động': 'active',
    'hoạt động': 'active',
    'ngừng hoạt động': 'inactive',
    'ngừng kinh doanh': 'inactive',
    'tạm ngừng': 'inactive',
    'đã đóng': 'inactive',
};

function parseStatus(text) {
    const key = String(text == null ? '' : text).trim().toLowerCase();
    return STATUS_MAP[key] || 'active';
}

/** Bỏ dấu tiếng Việt để so khớp tên hành chính bền hơn. */
function stripDiacritics(s) {
    return String(s == null ? '' : s)
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .replace(/đ/g, 'd').replace(/Đ/g, 'D');
}

const ADMIN_PREFIXES = [
    'thành phố', 'tp.', 'tp', 'tinh', 'tỉnh',
    'quận', 'huyện', 'thị xã', 'thị trấn', 'thi tran', 'thi xa',
    'phường', 'xã', 'phuong', 'xa', 'quan', 'huyen',
];

/**
 * Chuẩn hoá tên đơn vị hành chính để so khớp với res_address_entity.name:
 * bỏ prefix (Thành phố/Tỉnh/Quận/Huyện/Phường/Xã…), bỏ dấu, lowercase, gộp khoảng trắng.
 * "Thành phố Hà Nội" → "ha noi"; "Phường Mễ Trì" → "me tri".
 */
function normalizeAdmin(name) {
    let s = stripDiacritics(name).toLowerCase().replace(/\s+/g, ' ').trim();
    for (const p of ADMIN_PREFIXES) {
        const pf = stripDiacritics(p).toLowerCase();
        if (s.startsWith(pf + ' ')) {
            s = s.slice(pf.length + 1).trim();
            break;
        }
    }
    return s;
}

function clean(v) {
    if (v == null) return '';
    return String(v).trim();
}

/** Ép số tiền (bỏ ký tự không phải số); rỗng/không hợp lệ → null. */
function toAmount(v) {
    if (v == null || String(v).trim() === '') return null;
    const n = Number(String(v).replace(/[^\d.-]/g, ''));
    return Number.isNaN(n) ? null : n;
}

/**
 * Map 1 dòng (object keyed theo header Excel) → điểm bán chuẩn hoá.
 * Trả null nếu thiếu Mã KH (bỏ qua dòng rỗng).
 */
function mapRecord(rowObj) {
    const r = {};
    for (const [header, key] of Object.entries(HEADER_MAP)) {
        r[key] = clean(rowObj[header]);
    }
    if (!r.code && !r.external_code) return null; // VNPOST: có thể chỉ có Mã điểm VNPOST (= Mã KH)
    const meta = {};
    const credit = toAmount(r.credit_limit);
    if (credit != null) meta.credit_limit = credit;
    if (r.payment_type) meta.payment_type = r.payment_type;
    if (r.payment_method) meta.payment_method = r.payment_method;
    return {
        code: r.code,
        name: r.name,
        contact_number: r.contact_number,
        email: r.email,
        line1: r.line1,
        province: r.province,
        district: r.district,
        ward: r.ward,
        customer_type: r.customer_type,
        status: parseStatus(r.status_text),
        delivery_address: r.delivery_address,
        area: r.area,
        contact_name: r.contact_name,
        contact_title: r.contact_title,
        lat: r.lat,
        lng: r.lng,
        external_code: r.external_code,
        meta: Object.keys(meta).length ? { dms_import: meta } : null,
    };
}

/** C2 — Cột file mẫu import điểm bán (theo pos_type). VNPOST bắt buộc thêm "Mã điểm VNPOST". */
function templateHeaders(posType) {
    const base = ['Mã khách hàng', 'Khách hàng', 'SĐT', 'Loại khách hàng', 'Trạng thái', 'Tỉnh/Thành phố', 'Quận/Huyện', 'Phường/Xã',
        'Địa chỉ', 'Địa chỉ giao hàng', 'Khu vực', 'Người liên hệ', 'Chức vụ', 'Email', 'Lat', 'Lng'];
    // 08/09 — VNPOST: Mã KH = Mã điểm VNPOST → mẫu không còn cột "Mã khách hàng".
    return posType === 'vnpost' ? ['Mã điểm VNPOST'].concat(base.slice(1)) : base;
}

/** Cột bắt buộc theo loại: BTNET cần Mã khách hàng + Khách hàng; VNPOST cần Mã điểm VNPOST + Khách hàng. */
function requiredHeaders(posType) {
    return posType === 'vnpost' ? ['Mã điểm VNPOST', 'Khách hàng'] : REQUIRED_HEADERS;
}

/** Header bắt buộc tối thiểu để coi file là backup DMS hợp lệ. */
const REQUIRED_HEADERS = ['Mã khách hàng', 'Khách hàng'];

module.exports = { HEADER_MAP, STATUS_MAP, REQUIRED_HEADERS, requiredHeaders, parseStatus, stripDiacritics, normalizeAdmin, mapRecord, templateHeaders };
