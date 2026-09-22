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
    'Loại điểm bán', 'Mã điểm VNPOST', // C2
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
/**
 * Toạ độ điểm bán — HELPER DUY NHẤT, mọi chỗ đọc toạ độ KH phải đi qua đây.
 * Nguyên tắc: toạ độ CỬA HÀNG ≠ toạ độ ĐỊA CHỈ hành chính. res_address bị DÙNG CHUNG
 * (find_or_create tái sử dụng theo ward_id+line1) nên toạ độ per-KH nằm ở rt_customer_ext;
 * res_address.lat/lng chỉ còn là fallback cho dữ liệu cũ.
 * @param {object} cust wh.customer (có thể kèm address_lat/address_lng từ join, hoặc lat/lng)
 * @param {object} ext rt_customer_ext của KH (hoặc null)
 * @returns {{lat: number|null, lng: number|null, source: string|null}} source: coords_source
 *          của ext ('sale_gps'|'geocode'|'admin'|'import'|'ext') hoặc 'address' (fallback) hoặc null
 */
function customerCoords(cust, ext) {
    if (ext && ext.lat != null && ext.lng != null) {
        return { lat: Number(ext.lat), lng: Number(ext.lng), source: ext.coords_source || 'ext' };
    }
    // Bị đánh dấu "toạ độ không đáng tin" (address dùng chung → toạ độ của KH khác):
    // KHÔNG fallback address — trả null để App/web hiện "chưa có toạ độ", sale đi lấy lại.
    if (ext && ext.coords_untrusted) {
        return { lat: null, lng: null, source: null };
    }
    const c = cust || {};
    const lat = c.address_lat != null ? c.address_lat : (c.lat != null ? c.lat : null);
    const lng = c.address_lng != null ? c.address_lng : (c.lng != null ? c.lng : null);
    if (lat != null && lng != null) return { lat: Number(lat), lng: Number(lng), source: 'address' };
    return { lat: null, lng: null, source: null };
}

function buildPointRows(customers, ctx = {}) {
    const extBy = ctx.extByCustomer || {};
    const grpBy = ctx.groupsByCustomer || {};
    const rtBy = ctx.routesByCustomer || {};
    const lastVisitBy = ctx.lastVisitByCustomer || {};
    return (customers || []).map((c) => {
        const ext = extBy[c.id] || {};
        const lastVisit = lastVisitBy[c.id];
        const coords = customerCoords(c, ext); // ext ưu tiên, fallback res.address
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
            // #11 — viếng thăm gần nhất + định vị (toạ độ per-KH: ext ưu tiên, fallback res.address)
            'Lần thăm gần nhất': lastVisit ? formatVN(lastVisit) : 'Chưa thăm',
            'Định vị': formatLatLng(coords.lat, coords.lng),
            // #9 — lịch sử tạo/sửa. 'Người cập nhật': wh.customer chưa có updated_by, sys.log nặng → '—'.
            'Ngày tạo': formatVN(c.created_at),
            'Cập nhật': formatVN(c.updated_at),
            'Người cập nhật': '—',
            'Loại điểm bán': posTypeLabel(ext.pos_type),
            'Mã điểm VNPOST': ext.external_code || '',
            _ext: {
                customer_type: ext.customer_type || '',
                status: ext.status || 'active',
                delivery_address: ext.delivery_address || '',
                area: ext.area || '',
                contact_name: ext.contact_name || '',
                contact_title: ext.contact_title || '',
                pos_type: normalizePosType(ext.pos_type),
                external_code: ext.external_code || '',
            },
        };
    });
}

/* ===================== Panel chi tiết điểm bán (#19/#20) ===================== */

/**
 * Quy tắc field (19_CUSTOMER_DETAIL_PANEL_GUIDE §3):
 * - Trường chung của KH → wh.customer.
 * - Trường chỉ phục vụ đi tuyến → rt_customer_ext.
 */
const GENERAL_FIELDS = ['name', 'billing_name', 'email', 'contact_number', 'address_raw',
    'notes', 'tax_code', 'birthday'];
const EXT_FIELDS = ['customer_type', 'status', 'delivery_address', 'area', 'contact_name', 'contact_title',
    'zalo_phone', 'zalo_account', 'facebook_url', 'pos_type', 'external_code'];

/* ===================== C2 — Loại điểm bán BTNET / VNPOST ===================== */
const POS_TYPES = ['btnet', 'vnpost'];
const POS_TYPE_LABELS = { btnet: 'BTNET', vnpost: 'VNPOST' };
/** Chuẩn hoá đọc: rỗng/lạ → 'btnet' (mặc định, không seed). */
function normalizePosType(v) {
    const t = String(v == null ? '' : v).trim().toLowerCase();
    return t === 'vnpost' ? 'vnpost' : 'btnet';
}
function posTypeLabel(v) {
    return POS_TYPE_LABELS[normalizePosType(v)];
}
/**
 * Mã điểm VNPOST (khoá ghép tồn btcom26; từ 08/09 CŨNG LÀ Mã KH của điểm VNPOST): bắt đầu bằng 6 chữ số,
 * có thể kèm hậu tố ≤10 ký tự chữ/số (ngăn bằng '.' hoặc '-' hoặc liền), ví dụ 445250 · 445250.HA · 000010HA.
 * Chữ tự in hoa. Rỗng → null; sai → ném lỗi.
 */
const EXTERNAL_CODE_RE = /^\d{6}(?:[.-][A-Z0-9]{1,10}|[A-Z][A-Z0-9]{0,9})?$/; // hậu tố liền phải bắt đầu bằng chữ (1234567 ≠ hợp lệ)
const EXTERNAL_CODE_HINT = 'Mã điểm VNPOST phải bắt đầu bằng 6 chữ số, có thể kèm hậu tố (ví dụ 445250 hoặc 445250.HA)';
function normalizeExternalCode(v) {
    const t = String(v == null ? '' : v).trim().toUpperCase();
    if (!t) return null;
    if (!EXTERNAL_CODE_RE.test(t)) throw new Error(EXTERNAL_CODE_HINT);
    return t;
}
// ⚠ 'segment' KHÔNG đưa vào EXT_FIELDS — nó được resolve thành nhóm thực (groups) TRƯỚC khi ghi.

/** Nhãn hiển thị cho tab Lịch sử (gộp trường chung + ext). */
const FIELD_LABELS = {
    name: 'Tên', billing_name: 'Tên hóa đơn', email: 'Email', contact_number: 'SĐT',
    address_raw: 'Địa chỉ', notes: 'Ghi chú', tax_code: 'MST/CCCD', birthday: 'Ngày sinh',
    customer_type: 'Loại KH', status: 'Trạng thái', delivery_address: 'Địa chỉ giao hàng',
    area: 'Khu vực', contact_name: 'Người liên hệ', contact_title: 'Chức vụ',
    zalo_phone: 'SĐT Zalo', zalo_account: 'Tên TK Zalo', facebook_url: 'Link Facebook',
    pos_type: 'Loại điểm bán', external_code: 'Mã điểm VNPOST',
    segment: 'Phân khúc', // chỉ để hiển thị diff duyệt/lịch sử — không phải cột bảng
    ward: 'Phường/Xã', // hiển thị TÊN xã cho người duyệt (yêu cầu sửa gửi `ward_id` là số)
};

/**
 * Rule MST/CCCD (A1): chỉ chữ số và dấu "-" (vd 0101234567, 012345678901, 0123456789-001);
 * "-" chỉ được nằm GIỮA các cụm số ("-", "-01", "01-" bị loại). Trần 64 ký tự = cột DB varchar(64)
 * (chặn ở BE để lỗi rõ tiếng Việt thay vì lỗi Postgres "value too long").
 */
const TAX_CODE_RE = /^\d+(-\d+)*$/;
const TAX_CODE_MAX = 64;

/**
 * Validate NHẸ các trường KH mới — CHỈ khi có nhập (để trống → bỏ qua, không lỗi).
 * Trả BẢN SAO đã chuẩn hoá (không mutate arg): facebook_url tự thêm https://,
 * zalo_phone bỏ khoảng trắng/chấm/gạch. Sai định dạng → ném lỗi tiếng Việt.
 */
function normalizeCustomerFields(arg) {
    const out = Object.assign({}, arg || {});
    const has = (k) => out[k] != null && String(out[k]).trim() !== '';
    if (has('email')) {
        const v = String(out.email).trim();
        if (!/^\S+@\S+\.\S+$/.test(v)) throw new Error('Email không đúng định dạng');
        out.email = v;
    }
    // A1 (đợt 2): "MST/CCCD" — nhận cả MST (10/13 số) lẫn CCCD (12 số) và MST chi nhánh
    // dạng 0123456789-001 → CHỈ chữ số + dấu "-", KHÔNG giới hạn độ dài ở BE (cột DB varchar(64)).
    // Bỏ khoảng trắng/chấm; giữ dấu "-". Gửi rỗng (có key) → null để xoá được giá trị cũ.
    if (Object.prototype.hasOwnProperty.call(out, 'tax_code') && !has('tax_code')) {
        out.tax_code = null;
    }
    if (has('tax_code')) {
        const v = String(out.tax_code).replace(/[\s.]/g, '');
        if (!TAX_CODE_RE.test(v)) throw new Error('MST/CCCD chỉ gồm chữ số và dấu "-"');
        if (v.length > TAX_CODE_MAX) throw new Error(`MST/CCCD tối đa ${TAX_CODE_MAX} ký tự`);
        out.tax_code = v;
    }
    if (has('facebook_url')) {
        let v = String(out.facebook_url).trim();
        if (!/^https?:\/\//i.test(v)) v = 'https://' + v;
        try {
            const u = new URL(v);
            if (!u.hostname || !u.hostname.includes('.')) throw new Error('bad');
        } catch (e) {
            throw new Error('Link Facebook không hợp lệ');
        }
        out.facebook_url = v;
    }
    if (has('zalo_phone')) {
        const v = String(out.zalo_phone).replace(/[\s.-]/g, '');
        if (!/^\+?\d{9,12}$/.test(v)) throw new Error('SĐT Zalo không đúng định dạng');
        out.zalo_phone = v;
    }
    return out;
}

/**
 * Tách payload sửa của panel thành { general, ext } để ghi ĐÚNG NƠI theo field.
 * Chỉ lấy các khoá có mặt trong arg (hasOwnProperty) — không bịa null cho field không gửi.
 * @param {object} arg payload từ form panel
 * @returns {{general: object, ext: object}}
 */
function splitCustomerFields(arg) {
    const src = arg || {};
    const general = {};
    const ext = {};
    for (const k of GENERAL_FIELDS) if (Object.prototype.hasOwnProperty.call(src, k)) general[k] = src[k];
    for (const k of EXT_FIELDS) if (Object.prototype.hasOwnProperty.call(src, k)) ext[k] = src[k];
    return { general, ext };
}

/** Chuẩn hoá giá trị để so sánh/hiển thị: null/undefined/'' → ''; còn lại → String. */
function _norm(v) {
    if (v == null || v === '') return '';
    return String(v);
}

/** Hiển thị giá trị 1 trường theo nhãn (status đổi mã→nhãn). */
function _displayValue(field, v) {
    const s = _norm(v);
    if (!s) return '';
    return field === 'status' ? statusLabel(s) : s;
}

/**
 * Tái dựng lịch sử thay đổi "cũ → mới" từ chuỗi snapshot sys_log.
 *
 * sys_log chỉ lưu GIÁ TRỊ MỚI (info = args đã ghi), KHÔNG lưu giá trị cũ. Vì vậy ta đi
 * tuần tự theo thời gian, giữ "trạng thái hiện hành" của từng trường rồi suy ra cũ→mới.
 * Trường info thuộc cả wh.customer (chung) lẫn rt_customer_ext (đi tuyến); tên trường
 * không trùng nhau nên dùng CHUNG một bản đồ running.
 *
 * @param {object[]} logs sys_log của KH, SẮP XẾP TĂNG dần theo created_at. Mỗi log:
 *        { id, username, action, info(object args đã ghi), created_at }
 * @param {object[]} [edits] draft sửa của sale ĐÃ DUYỆT (làm giàu người gửi):
 *        [{ approver(username), saleman_name, approved_at }]
 * @returns {object[]} mỗi dòng (MỚI nhất trước): { time, user, sender|null, action, changes:[{field,label,old,new}] }
 */
function buildHistoryRows(logs, edits = []) {
    const running = {};
    const pendingEdits = (edits || []).map((e) => ({
        approver: _norm(e.approver),
        saleman_name: e.saleman_name || '',
        at: e.approved_at ? moment(e.approved_at).valueOf() : null,
        used: false,
    }));
    const rows = [];
    for (const log of (logs || [])) {
        const info = (log && log.info) || {};
        const isCreate = String(log.action || '').indexOf('tạo') === 0;
        const changes = [];
        for (const field of Object.keys(FIELD_LABELS)) {
            if (!Object.prototype.hasOwnProperty.call(info, field)) continue;
            const oldV = _norm(running[field]);
            const newV = _norm(info[field]);
            if (oldV === newV) continue; // không đổi → bỏ qua
            changes.push({
                field,
                label: FIELD_LABELS[field],
                old: isCreate ? '' : _displayValue(field, running[field]),
                new: _displayValue(field, info[field]),
            });
            running[field] = info[field];
        }
        if (!changes.length && !isCreate) continue; // bản ghi không đổi gì hiển thị được
        // Làm giàu: nếu là cập nhật do duyệt yêu cầu sửa của sale → gắn người gửi.
        let sender = null;
        let approvedAt = null;
        if (!isCreate) {
            const t = log.created_at ? moment(log.created_at).valueOf() : null;
            let best = null;
            for (const e of pendingEdits) {
                if (e.used || e.approver !== _norm(log.username)) continue;
                if (t != null && e.at != null && Math.abs(t - e.at) > 5000) continue; // cùng thời điểm duyệt (±5s)
                best = e; break;
            }
            if (best) {
                best.used = true;
                sender = best.saleman_name;
                // Mốc DUYỆT (approved_at thật của draft) — để biết "duyệt lúc nào", không chỉ "sửa lúc nào".
                approvedAt = best.at != null ? formatVN(best.at) : null;
            }
        }
        rows.push({
            time: formatVN(log.created_at),
            user: log.username || '',
            sender,
            approved_at: approvedAt,
            action: isCreate ? 'Khởi tạo' : 'Cập nhật',
            changes,
        });
    }
    return rows.reverse(); // mới nhất lên đầu
}

/**
 * Diff "cũ → mới" cho 1 yêu cầu SỬA KH chờ duyệt. license_data.changes CHỈ lưu giá trị MỚI,
 * nên ghép với giá trị HIỆN HÀNH (current) để người duyệt thấy rõ thay đổi trước khi duyệt.
 * @param {object} changes {field: newValue} — chỉ giá trị mới (từ draft).
 * @param {object} current {field: value} — giá trị hiện hành gộp wh.customer + rt_customer_ext.
 * @returns {object[]} [{field,label,old,new}] — CHỈ trường thực sự đổi; thứ tự theo FIELD_LABELS.
 */
function buildEditDiff(changes, current = {}) {
    const src = changes || {};
    const cur = current || {};
    const out = [];
    for (const field of Object.keys(FIELD_LABELS)) {
        if (!Object.prototype.hasOwnProperty.call(src, field)) continue;
        if (_norm(cur[field]) === _norm(src[field])) continue; // không đổi → bỏ qua
        out.push({
            field,
            label: FIELD_LABELS[field],
            old: _displayValue(field, cur[field]),
            new: _displayValue(field, src[field]),
        });
    }
    return out;
}

module.exports = {
    POINT_COLUMNS, buildPointRows, statusLabel, formatVN, formatLatLng, customerCoords,
    POS_TYPES, POS_TYPE_LABELS, normalizePosType, posTypeLabel, normalizeExternalCode, EXTERNAL_CODE_RE, EXTERNAL_CODE_HINT,
    GENERAL_FIELDS, EXT_FIELDS, FIELD_LABELS, splitCustomerFields, buildHistoryRows, buildEditDiff,
    normalizeCustomerFields,
    TAX_CODE_RE,
    TAX_CODE_MAX,
};
