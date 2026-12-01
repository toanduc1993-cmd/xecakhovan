/**
 * Người nhận, số điện thoại, giá trị giữ chỗ (YCBS-03 gói A, SPEC-ycbs03-goi-A §2.3–2.4, quyết định 01/12/2026).
 * Cùng quy tắc với gói integ-xeca (lib/drop-check.js) — sửa một bên thì sửa cả hai.
 *  - Giá trị giữ chỗ: danh sách trong thiết lập xeca-khovan.print.invalid_values, phân cách "|", so không phân biệt hoa thường,
 *    bỏ khoảng trắng đầu cuối.
 *  - Số điện thoại: chuẩn hoá (bỏ dấu cách, chấm, gạch; +84 / 84 -> 0) rồi kiểm chỉ gồm chữ số, 9–11 chữ số, không lặp một chữ số.
 *    Phiếu in số đã chuẩn hoá.
 * Không ghi số điện thoại vào nhật ký (CLAUDE.md).
 */
const SETTING_INVALID = 'xeca-khovan.print.invalid_values';
const DEFAULT_INVALID = ['Không có', 'Không', '0', 'N/A', '-', '.'];
const SEPARATOR = ' · '; // gói integ-xeca ghép "họ tên · số điện thoại" (lib/payload.js dropContact)

const clean = v => (v == null ? '' : String(v).trim());
const fold = v => clean(v).toLocaleLowerCase('vi');

/** Danh sách giá trị giữ chỗ từ chuỗi thiết lập; rỗng / "-" (chưa đặt) -> mặc định. */
function parseInvalid(value){
    const v = clean(value);
    if (!v || v === '-') return DEFAULT_INVALID.slice();
    const list = v.split('|').map(s => s.trim()).filter(Boolean);
    return list.length ? list : DEFAULT_INVALID.slice();
}

async function loadInvalid(client){
    try {
        const rs = await client.query('SELECT _value FROM res_setting WHERE id = $1', [SETTING_INVALID]);
        return parseInvalid(rs.rowCount ? rs.rows[0]._value : null);
    } catch (e){
        if (e.code === '42P01') return DEFAULT_INVALID.slice();
        throw e;
    }
}

/** Ô trống hoặc trùng một giá trị giữ chỗ. */
function isPlaceholder(value, invalid = DEFAULT_INVALID){
    const v = fold(value);
    return !v || invalid.some(x => fold(x) === v);
}

/** "+84 912.345-678" -> "0912345678". Không phải số điện thoại thì trả chuỗi đã bỏ ký tự phân cách. */
function normalizePhone(raw){
    let s = clean(raw).replace(/[\s.\-()]/g, '');
    if (s.startsWith('+84')) s = '0' + s.slice(3);
    else if (/^84\d{9,10}$/.test(s)) s = '0' + s.slice(2);
    return s;
}

/** Lỗi định dạng số điện thoại (đã chuẩn hoá) hoặc null. */
function phoneProblem(raw){
    const p = normalizePhone(raw);
    if (!/^\d+$/.test(p)) return 'chỉ gồm chữ số';
    if (p.length < 9 || p.length > 11) return 'cần 9–11 chữ số';
    if (/^(\d)\1+$/.test(p)) return 'không được lặp một chữ số';
    return null;
}

/**
 * Họ tên, số điện thoại người nhận của điểm giao (quyết định 5):
 *  1. contact_name / contact_phone (gói integ-xeca từ 2.0.0);
 *  2. contact "họ tên · số điện thoại";
 *  3. contact cũ không có " · ": dãy số cuối chuỗi là số điện thoại nếu hợp lệ; không có thì coi là thiếu số điện thoại.
 */
function splitContact(drop){
    const d = drop || {};
    if (d.contact_name !== undefined || d.contact_phone !== undefined){
        return {name: clean(d.contact_name), phone: clean(d.contact_phone)};
    }
    const c = clean(d.contact);
    if (!c) return {name: '', phone: ''};
    const at = c.lastIndexOf(SEPARATOR);
    if (at >= 0) return {name: clean(c.slice(0, at)), phone: clean(c.slice(at + SEPARATOR.length))};
    const m = /^(.*?)[\s,;:–-]*(\+?\d[\d\s.\-]{6,}\d)\s*$/.exec(c);
    if (m && !phoneProblem(m[2])) return {name: clean(m[1]), phone: clean(m[2])};
    return {name: c, phone: ''};
}

const MSG_FIX = 'báo Vận hành BTCOM sửa điểm giao trên Lilog';

/** Lỗi của một ô: thiếu, giá trị giữ chỗ, (số điện thoại) sai định dạng. */
function fieldProblem(label, value, invalid, {phone = false, fix = MSG_FIX} = {}){
    const v = clean(value);
    if (!v) return `Thiếu ${label} — ${fix}`;
    if (isPlaceholder(v, invalid)) return `${label} không hợp lệ: "${v}" — ${fix}`;
    if (phone){
        const p = phoneProblem(v);
        if (p) return `${label} không hợp lệ: "${v}" (${p}) — ${fix}`;
    }
    return null;
}

/**
 * Địa chỉ: ngoài cả chuỗi, kiểm cả ĐOẠN ĐẦU (trước dấu phẩy đầu tiên) — Lilog ghép "số nhà / đường, xã, huyện, tỉnh", nên
 * "Không có, Hưng Bình, Vinh, Nghệ An" không trùng giá trị giữ chỗ nhưng thực chất thiếu địa chỉ (góp ý 01/12/2026).
 */
function addressProblem(label, value, invalid, opts){
    const whole = fieldProblem(label, value, invalid, opts);
    if (whole) return whole;
    const v = clean(value);
    const head = clean(v.split(',')[0]);
    if (v.includes(',') && isPlaceholder(head, invalid)){
        return `${label} không hợp lệ: "${v}" (đoạn đầu "${head}") — ${(opts && opts.fix) || MSG_FIX}`;
    }
    return null;
}

/** Bốn ô bắt buộc của điểm giao chặng 2 (phiếu xuất kho): tên bưu điện, địa chỉ, họ tên, số điện thoại. */
function dropProblems(drop, invalid = DEFAULT_INVALID){
    const d = drop || {};
    const who = splitContact(d);
    return [
        fieldProblem('Tên bưu điện', d.name, invalid),
        addressProblem('Địa chỉ bưu điện', d.address, invalid),
        fieldProblem('Họ tên người nhận', who.name, invalid),
        fieldProblem('Số điện thoại người nhận', who.phone, invalid, {phone: true}),
    ].filter(Boolean);
}

/**
 * Điểm giao trả cho web / ứng dụng: luôn có đủ contact_name, contact_phone và contact (ghép " · ") — ứng dụng tài xế hiện đọc
 * `contact`; gói integ-xeca mới gửi hai trường riêng. Không sửa dữ liệu đã lưu.
 */
function withContact(drop){
    if (!drop || typeof drop !== 'object') return drop;
    const who = splitContact(drop);
    if (!who.name && !who.phone) return drop;
    return Object.assign({}, drop, {contact_name: who.name, contact_phone: who.phone,
        contact: clean(drop.contact) || [who.name, who.phone].filter(Boolean).join(SEPARATOR)});
}

module.exports = {SETTING_INVALID, DEFAULT_INVALID, SEPARATOR, parseInvalid, loadInvalid, isPlaceholder, normalizePhone, phoneProblem,
    splitContact, fieldProblem, addressProblem, dropProblems, withContact};
