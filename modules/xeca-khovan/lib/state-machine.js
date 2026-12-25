/**
 * State machine yêu cầu vận chuyển — NGUỒN DUY NHẤT cho trạng thái và điều kiện chuyển
 * (ADR XK-0004, SPEC mục 3). File này thuần (không DB) để test được toàn bộ quy tắc.
 *
 * Mỗi action: {leg, step, from[], to, roles[], event, guard(req, input, deps) -> {errors, patch, lines, ...}}
 *  - to = null: action không đổi trạng thái (chỉ ghi mốc + sự kiện).
 *  - guard trả về errors (mảng chuỗi) — rỗng nghĩa là hợp lệ.
 *
 * deps (do lib/transition.js nạp): {lines, ref_qty: Map(line_id -> qty mốc tham chiếu), trip,
 *   trip_weight, geo: {station, warehouse, radius_m}, now: Date (giờ máy chủ), at: Date (giờ thao tác — giờ máy nếu lệch
 *   ≤ 5 phút, YCBS-01 §12.1), docs: {tokhai, px, bbcl} chứng từ hiện hành, handover_code, px_errors}
 *
 * Tác dụng phụ ngoài trạng thái do guard KHAI BÁO, transition.js thực hiện trong cùng transaction (SPEC-ycbs01 §5):
 *   docs: [{kind, op}] (lib/documents.js), charge: {kind} (lib/billing.js), line_flags: Map(line_id -> {stock_in_status, missing_expiry})
 */
const crypto = require('crypto');
const {distanceMeters} = require('./geo');
const shortage = require('./shortage');
const stationReceiver = require('./station-receiver');
// YCBS-03 Gói J (quyết định 01/12/2026): bước 7 không cho nhập vượt số đã xuất — câu báo nói cách xử lý (ứng dụng hiện tại hiện nguyên câu).
const OVER_SHIPPED_HINT = 'Chỉ nhận đúng số đã xuất; hàng thừa để lại kho và báo thủ kho xuất bổ sung trên Lilog nếu cần gửi thêm.';

const LEG = {HN_TO_SN: 1, SN_TO_POST: 2};

const S = {
    WAITING_CONFIRM: 'waiting_confirm',
    CONFIRMED: 'confirmed',
    REJECTED: 'rejected',
    SCHEDULED: 'scheduled',
    HN_ASSIGNED: 'hn_assigned',
    HN_ACCEPTED: 'hn_accepted',
    PICKED_UP: 'picked_up',
    AWAITING_HANDOVER: 'awaiting_handover',
    HANDED_OVER: 'handed_over',
    HANDOVER_REFUSED: 'handover_refused',
    IN_TRANSIT: 'in_transit',
    AWAITING_STOCK_IN: 'awaiting_stock_in',
    CLOSED: 'closed',
    ASSIGNED: 'assigned',
    SHIPPED: 'shipped',
    DELIVERED: 'delivered',
    RETURNED: 'returned',
    COMPLETED: 'completed',
    ARCHIVED: 'archived',
    CANCELLED: 'cancelled',
};

/**
 * Bảng trạng thái duy nhất (YCBS-01 §10, YC1-14): mọi màn hình, thông báo, app, mẫu in, sự kiện dùng đúng các tên này.
 * {p} = tên đối tác của kho trung chuyển (Sao Nghệ, Văn Minh… — ADR XK-0006); statusText() điền vào.
 */
const STATUS_TEXT_TPL = {
    waiting_confirm: 'Chờ {p} xác nhận',
    confirmed: '{p} đã xác nhận',
    rejected: '{p} từ chối',
    scheduled: 'Đã có lịch nhận',
    hn_assigned: 'Đã phân công tài xế XECA',
    hn_accepted: 'Tài xế XECA đã nhận việc',
    picked_up: 'Đang chuyển ra bến',
    awaiting_handover: 'Chờ {p} nhận tại bến',
    handed_over: '{p} đã nhận tại bến',
    handover_refused: 'Từ chối nhận tại bến',
    in_transit: 'Đang về kho {p}',
    awaiting_stock_in: 'Chờ nhập kho',
    closed: 'Đã nhập kho {p}',
    assigned: 'Đã gán tài xế giao',
    shipped: 'Đã xuất kho – đang giao',
    delivered: 'Đã giao – chờ biên bản',
    returned: 'Trả về kho',
    completed: 'Hoàn tất',
    archived: 'Đã nhận 02 liên',
    cancelled: 'Đã huỷ',
};

/** Nhãn trạng thái; [partner] = đối tác của kho trung chuyển (mặc định "đối tác"). */
function statusText(status, partner){
    const tpl = STATUS_TEXT_TPL[status];
    if (!tpl) return status;
    const p = String(partner || '').trim() || 'đối tác';
    const text = tpl.replace('{p}', p);
    return text.charAt(0).toUpperCase() + text.slice(1);
}

// Nhãn không có tên đối tác cụ thể (nơi chưa biết kho trung chuyển).
const STATUS_TEXT = Object.fromEntries(Object.keys(STATUS_TEXT_TPL).map(k => [k, statusText(k)]));

// Trạng thái từ đó trở đi nguồn (Lilog BTCOM) không được sửa/huỷ nữa (URD b1, b14).
const LOCKED_FROM = {
    [LEG.HN_TO_SN]: [S.PICKED_UP, S.AWAITING_HANDOVER, S.HANDED_OVER, S.HANDOVER_REFUSED, S.IN_TRANSIT, S.AWAITING_STOCK_IN, S.CLOSED],
    [LEG.SN_TO_POST]: [S.SHIPPED, S.DELIVERED, S.RETURNED, S.COMPLETED, S.ARCHIVED],
};

const ROLE = {
    OPS3: 'ops3',       // Vận hành đối tác
    OPSX: 'opsx',       // Vận hành XECA
    DRV_HN: 'drv_hn',   // Tài xế XECA chặng Hà Nội (= hn_driver)
    DRV_SN: 'drv_sn',   // Tài xế đối tác (= sn_driver chặng 1, = trip.driver chặng 2)
};

// tokhai: ảnh tờ khai gửi hàng đã ký (b7, D07).
const PHOTO_KINDS = ['goods', 'receipt', 'tokhai', 'damage', 'other'];
const MAX_PHOTOS = 10; // YCBS-01 §12.4

// ─── helpers dùng chung cho guard ─────────────────────────────────────────────

function isBlank(v){
    return v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
}

function photosOf(input){
    return Array.isArray(input.photos) ? input.photos : [];
}

/**
 * Kiểm tra số thực tế theo dòng: đủ mọi dòng, không trùng, qty >= 0, qty <= mốc tham chiếu,
 * lệch so với tham chiếu phải có lý do (và ảnh nếu requirePhotoOnDiff).
 */
function checkLines(input, deps, opts = {}){
    const errors = [];
    const given = Array.isArray(input.lines) ? input.lines : [];
    const byId = new Map();
    for (const l of given){
        if (byId.has(l.request_line)){
            errors.push(`Dòng ${l.request_line} bị gửi trùng`);
        }
        byId.set(l.request_line, l);
    }
    let hasDiff = false;
    let total = 0;
    const out = [];
    for (const line of deps.lines){
        const l = byId.get(line.id);
        if (!l){
            errors.push(`Thiếu số thực tế cho dòng ${line.product_code}`);
            continue;
        }
        byId.delete(line.id);
        const qty = Number(l.qty);
        const ref = deps.ref_qty.has(line.id) ? Number(deps.ref_qty.get(line.id)) : Number(line.qty);
        if (!Number.isFinite(qty) || qty < 0){
            errors.push(`Số lượng dòng ${line.product_code} không hợp lệ`);
            continue;
        }
        if (qty > ref){
            errors.push(`Dòng ${line.product_code}: ${qty} vượt số ${opts.refLabel || 'yêu cầu'} ${ref}${opts.overHint ? `. ${opts.overHint}` : ''}`);
        }
        if (qty !== ref){
            hasDiff = true;
            if (isBlank(l.reason)){
                errors.push(`Dòng ${line.product_code} lệch (${qty}/${ref}) phải có lý do`);
            }
        }
        if (opts.requireLot){
            if (isBlank(l.lot)) errors.push(`Dòng ${line.product_code}: thiếu số lô`);
            if (isBlank(l.expired_date)) errors.push(`Dòng ${line.product_code}: thiếu hạn dùng`);
        }
        total += qty;
        out.push({
            request_line: line.id, qty, reason: l.reason || null,
            lot: l.lot || null, expired_date: l.expired_date || null, mfg_date: l.mfg_date || null,
        });
    }
    for (const extra of byId.keys()){
        errors.push(`Dòng ${extra} không thuộc yêu cầu`);
    }
    if (hasDiff && opts.requirePhotoOnDiff && photosOf(input).length === 0){
        errors.push('Có chênh lệch số lượng: bắt buộc ít nhất 1 ảnh');
    }
    return {errors, lines: out, hasDiff, total};
}

/** Geofence: trong bán kính quanh điểm cấu hình, hoặc phải có lý do (URD b8, b11). */
function checkGeofence(point, input, ctx, radius, label){
    if (!point) return [];               // chưa cấu hình điểm -> không kiểm
    if (!isBlank(input.reason)) return []; // ngoại lệ có lý do
    if (!Number.isFinite(ctx.lat) || !Number.isFinite(ctx.lng)){
        return [`Cần toạ độ hiện tại tại ${label}, hoặc ghi lý do`];
    }
    const d = distanceMeters(point, {lat: ctx.lat, lng: ctx.lng});
    if (d > radius){
        return [`Vị trí cách ${label} ${Math.round(d)} m (> ${radius} m): phải ghi lý do`];
    }
    return [];
}

function requireReason(input){
    return isBlank(input.reason) ? ['Phải nhập lý do'] : [];
}

function newHandoverCode(){
    return String(crypto.randomInt(0, 1000000)).padStart(6, '0');
}

/**
 * Mã bàn giao 6 số dẫn xuất (SPEC-ycbs01 T4): HMAC(khoá máy chủ, id yêu cầu ‖ số tờ khai). Server tính sẵn, trả cho tài xế XECA
 * trong chi tiết; tài xế đối tác chỉ nhận handoverHash() để kiểm khi cả hai bên ngoại tuyến (YCBS-01 §5.4).
 */
function handoverCode(secret, requestId, tokhaiNo){
    const mac = crypto.createHmac('sha256', String(secret)).update(`${requestId}|${tokhaiNo || ''}`).digest();
    return String(mac.readUInt32BE(0) % 1000000).padStart(6, '0');
}

function handoverHash(code, requestId){
    return crypto.createHash('sha256').update(`${code}|${requestId}`).digest('hex');
}

function photosOfKind(input, kind){
    return photosOf(input).filter(p => p.kind === kind);
}

/** Thời điểm thao tác dùng cho quy tắc giờ (YCBS-01 §12.1). */
function actAt(deps){
    return deps.at || deps.now;
}

function isoDate(d){
    const t = new Date(d.getTime() + 7 * 3600 * 1000); // ngày theo giờ Việt Nam
    return t.toISOString().slice(0, 10);
}

// Golive YCBS-01: KV1 tạo trước mốc này mà không có báo xuất kho chạy theo flow cũ (SPEC-ycbs01 §6.5).
const LEGACY_FLOW_BEFORE = new Date('2026-11-17T09:00:00+07:00');

/**
 * KV1 theo flow cũ: Lilog đã xuất kho khi nhận picked_up, dòng XECA là dòng đơn không có lô. b12 không đòi lô —
 * Lilog nhập theo các dòng đã xuất, giữ lô gốc (sự cố KV1-261115-00006).
 */
function isLegacyFlow(req){
    if (!req || req.leg !== LEG.HN_TO_SN || Number(req.shipped_report_no) > 0 || !req.created_at) return false;
    return new Date(req.created_at) < LEGACY_FLOW_BEFORE;
}

/**
 * b12 (YCBS-01 §5.5): lô và hạn dùng chỉ đọc từ Lilog — từ chối dữ liệu gửi lên có lot/expired_date. Vận hành chỉ nhập số
 * thực nhập + lý do, đánh dấu dòng hỏng (damaged + ảnh). Dòng hết hạn (HSD trước ngày nhập) / hỏng: không nhập kho (qty 0),
 * có biên bản. Dòng thiếu HSD: vẫn nhập, gắn cờ. Dòng thiếu lô: chặn (BTCOM xử lý trên Lilog), trừ đơn theo flow cũ.
 */
function stockInGuard(req, input, deps){
    const given = Array.isArray(input.lines) ? input.lines : [];
    const errors = [];
    const lotRequired = !isLegacyFlow(req);
    if (given.some(l => l.lot !== undefined || l.expired_date !== undefined || l.mfg_date !== undefined)){
        return {errors: ['Lô và hạn dùng lấy từ Lilog, không nhập ở bước 12']};
    }
    const byId = new Map(given.map(l => [l.request_line, l]));
    const today = isoDate(actAt(deps));
    const flags = new Map();
    const adjusted = [];
    let notStocked = false;
    for (const line of deps.lines){
        const l = byId.get(line.id);
        if (lotRequired && isBlank(line.lot)) errors.push(`Dòng ${line.product_code}: thiếu lô từ Lilog — BTCOM bổ sung trên Lilog`);
        const exp = line.expired_date ? String(line.expired_date).slice(0, 10) : null;
        if (exp && exp < today){
            flags.set(line.id, {stock_in_status: 'expired', missing_expiry: false});
            adjusted.push(Object.assign({}, l || {request_line: line.id}, {qty: 0, reason: (l && l.reason) || `Hết hạn ${exp}`}));
            notStocked = true;
            continue;
        }
        if (l && l.damaged){
            if (isBlank(l.reason)) errors.push(`Dòng ${line.product_code} hỏng: phải mô tả`);
            flags.set(line.id, {stock_in_status: 'damaged', missing_expiry: !exp});
            adjusted.push(Object.assign({}, l, {qty: 0}));
            notStocked = true;
            continue;
        }
        flags.set(line.id, {stock_in_status: null, missing_expiry: !exp});
        if (l) adjusted.push(l);
    }
    const r = checkLines({lines: adjusted.map(({damaged, ...rest}) => rest), photos: input.photos}, deps,
        {refLabel: 'đã nhận tại bến', requirePhotoOnDiff: true});
    for (const [id, f] of flags){
        const out = r.lines.find(x => x.request_line === id);
        if (!f.stock_in_status && out && out.qty < Number(deps.ref_qty.get(id) ?? out.qty)) f.stock_in_status = 'short';
        if (!f.stock_in_status) f.stock_in_status = 'stocked';
    }
    if (notStocked && !photosOf(input).length) errors.push('Dòng hết hạn / hỏng không nhập kho: bắt buộc ảnh');
    const docs = (r.hasDiff || notStocked) ? [{kind: 'bbcl', op: 'create', step: 12}] : [];
    // Lượt phí chính: nhập kho trung chuyển, theo số thực nhập (quyết định Ban sản phẩm 01/12/2026, SPEC-ycbs03-goi-B §2.7).
    return {errors: errors.concat(r.errors), lines: r.lines, line_flags: flags, docs, charge: {kind: 'stock_in'}};
}

// ─── định nghĩa action ────────────────────────────────────────────────────────

const ACTIONS = {};
function def(leg, name, spec){
    ACTIONS[`${leg}:${name}`] = Object.assign({leg, name}, spec);
}

// Chặng 1: Kho tổng BTCOM (HN) -> bến Nước Ngầm -> Kho trung chuyển
def(LEG.HN_TO_SN, 'confirm', {
    step: 3, from: [S.WAITING_CONFIRM], to: S.CONFIRMED, roles: [ROLE.OPS3], event: 'transport_request.accepted',
    driverType: '3pl',
    guard: (req, input, deps) => {
        const errors = [];
        if (!input.sn_driver) errors.push('Phải chọn tài xế đối tác nhận hàng tại bến');
        else if (!deps.drivers_ok) errors.push('Người được chọn không phải Tài xế đối tác của kho trung chuyển này (cần quyền b9, cùng kho trung chuyển)');
        // Người nhận tại bến = tài xế được chọn (ycbs03.4): lấy từ hồ sơ; input.receiver.name / phone của nơi gọi cũ bị bỏ qua.
        const r = errors.length ? {errors: [], patch: {}} : driverReceiver(deps);
        const extra = receiverPatch(withoutNamePhone(input), deps);
        return {errors: errors.concat(r.errors, extra.errors), patch: Object.assign({sn_driver: input.sn_driver}, extra.patch, r.patch)};
    },
});
def(LEG.HN_TO_SN, 'reject', {
    step: 3, from: [S.WAITING_CONFIRM], to: S.REJECTED, roles: [ROLE.OPS3], event: 'transport_request.rejected',
    guard: (req, input) => ({errors: requireReason(input)}),
});
def(LEG.HN_TO_SN, 'reassign_sn', {
    step: 3, from: [S.CONFIRMED, S.SCHEDULED], to: S.CONFIRMED, roles: [ROLE.OPS3], event: null,
    driverType: '3pl',
    guard: (req, input, deps) => {
        const errors = [];
        if (!input.sn_driver) errors.push('Phải chọn tài xế đối tác mới');
        else if (!deps.drivers_ok) errors.push('Người được chọn không phải Tài xế đối tác của kho trung chuyển này (cần quyền b9, cùng kho trung chuyển)');
        // Đổi tài xế thì thay cả tên lẫn số người nhận, không giữ số của người cũ (ycbs03.4).
        const r = errors.length ? {errors: [], patch: {}} : driverReceiver(deps);
        return {errors: errors.concat(r.errors), patch: Object.assign({sn_driver: input.sn_driver, pickup_time: null}, r.patch)};
    },
});
/**
 * Người nhận tại bến từ hồ sơ tài xế đối tác (lib/station-receiver.js): deps.sn_profile do transition.js nạp
 * ({name, phone ('' = chưa có / sai định dạng)}). Chưa có số -> từ chối, câu nói cách khai số.
 */
function driverReceiver(deps){
    const p = deps.sn_profile;
    if (!p || !p.phone) return {errors: [stationReceiver.missingPhoneText(p)], patch: {}};
    return {errors: [], patch: {receiver_name: p.name || null, receiver_phone: p.phone, receiver_changed_at: deps.now.toISOString()}};
}
/** Bỏ họ tên / số người nhận khỏi input (giữ giờ hẹn, ghi chú) — nguồn duy nhất là hồ sơ tài xế. */
function withoutNamePhone(input){
    if (!input || !input.receiver) return input || {};
    const rest = Object.assign({}, input.receiver);
    delete rest.name;
    delete rest.phone;
    return Object.assign({}, input, {receiver: rest});
}

// Người nhận tại bến (YCBS-01 §5.1): giờ hẹn, ghi chú. Họ tên / số lấy từ hồ sơ tài xế đối tác (ycbs03.4, driverReceiver).
function receiverPatch(input, deps){
    const r = input.receiver;
    if (!r) return {errors: [], patch: {}};
    const errors = [];
    const patch = {receiver_changed_at: deps.now.toISOString()};
    if (r.name !== undefined) patch.receiver_name = String(r.name || '').trim() || null;
    if (r.phone !== undefined){
        const phone = String(r.phone || '').replace(/[\s.]/g, '');
        if (phone && !/^\+?\d{9,15}$/.test(phone)) errors.push('Số điện thoại người nhận tại bến không hợp lệ');
        patch.receiver_phone = phone || null;
    }
    if (r.time !== undefined){
        const t = r.time ? new Date(r.time) : null;
        if (t && Number.isNaN(t.getTime())) errors.push('Giờ hẹn người nhận không hợp lệ');
        patch.receiver_time = t && !Number.isNaN(t.getTime()) ? t.toISOString() : null;
    }
    if (r.note !== undefined) patch.receiver_note = String(r.note || '').trim() || null;
    return {errors, patch};
}

def(LEG.HN_TO_SN, 'set_receiver', {
    step: 3, from: [S.WAITING_CONFIRM, S.CONFIRMED, S.SCHEDULED, S.HN_ASSIGNED], to: null, roles: [ROLE.OPS3], event: null,
    guard: (req, input, deps) => {
        if (!input.receiver) return {errors: ['Thiếu thông tin người nhận tại bến']};
        // Đơn đã gán tài xế đối tác: họ tên / số là của tài xế (hồ sơ), không sửa tay ở đây (ycbs03.4).
        return receiverPatch(req.sn_driver ? withoutNamePhone(input) : input, deps);
    },
});

def(LEG.HN_TO_SN, 'schedule', {
    step: 4, from: [S.CONFIRMED], to: S.SCHEDULED, roles: [ROLE.DRV_SN], event: null,
    guard: (req, input, deps) => {
        const errors = [];
        const t = input.pickup_time ? new Date(input.pickup_time) : null;
        if (!t || Number.isNaN(t.getTime())){
            return {errors: ['Phải chọn ngày giờ nhận hàng tại bến']};
        }
        // 20/12/2026 (anh Toàn): bỏ mọi điều kiện thời gian chặn thao tác — không còn "sau thời điểm chốt ít nhất 4 giờ",
        // không còn bắt lý do khi ngày nhận lệch ngày mong muốn (lý do gửi kèm vẫn ghi vào nhật ký như cũ).
        const busTrip = input.bus_trip === undefined ? undefined : (String(input.bus_trip || '').trim() || null);
        if (busTrip && busTrip.length > 50) errors.push('Chuyến xe tối đa 50 ký tự');
        const patch = {pickup_time: t.toISOString()};
        if (busTrip !== undefined) patch.bus_trip = busTrip;
        return {errors, patch};
    },
});
def(LEG.HN_TO_SN, 'assign_hn', {
    step: 5, from: [S.SCHEDULED], to: S.HN_ASSIGNED, roles: [ROLE.OPSX], event: null,
    driverType: 'xeca',
    guard: (req, input, deps) => {
        const errors = [];
        if (!input.hn_driver) errors.push('Phải chọn tài xế XECA');
        else if (!deps.drivers_ok) errors.push('Người được chọn không phải Tài xế XECA (cần quyền b7 — vd role "XECA - Tài xế XECA")');
        const t = input.hn_arrive_time ? new Date(input.hn_arrive_time) : null;
        if (!t || Number.isNaN(t.getTime())){
            errors.push('Phải nhập giờ tài xế XECA có mặt tại bến');
        }
        // 20/12/2026 (anh Toàn): bỏ "có mặt sớm hơn giờ nhận ít nhất 30 phút" và "phân công trước giờ nhận ít nhất 30 phút".
        return {errors, patch: {hn_driver: input.hn_driver, hn_arrive_time: t ? t.toISOString() : null}};
    },
});
def(LEG.HN_TO_SN, 'accept_hn', {
    step: 6, from: [S.HN_ASSIGNED], to: S.HN_ACCEPTED, roles: [ROLE.DRV_HN], event: null,
    // Người nhận tại bến bắt buộc trước b6 (YCBS-01 §5.1). ycbs03.4: lấy lại từ hồ sơ tài xế đối tác (đơn cũ thiếu người nhận,
    // hoặc hồ sơ vừa sửa ở màn Parties); hồ sơ chưa có số và đơn cũng chưa có người nhận mới chặn.
    guard: (req, input, deps) => {
        const p = deps && deps.sn_profile;
        if (p && p.phone){
            // Chỉ ghi khi khác thật: dời receiver_changed_at làm ứng dụng báo "Người nhận đã thay đổi" cho tài xế XECA.
            if (req.receiver_name === (p.name || null) && req.receiver_phone === p.phone) return {errors: []};
            return {errors: [], patch: {receiver_name: p.name || null, receiver_phone: p.phone, receiver_changed_at: deps.now.toISOString()}};
        }
        if (req.receiver_name && req.receiver_phone) return {errors: []};
        return {errors: [stationReceiver.acceptMissingText(p)]};
    },
});
def(LEG.HN_TO_SN, 'decline_hn', {
    step: 6, from: [S.HN_ASSIGNED], to: S.SCHEDULED, roles: [ROLE.DRV_HN], event: null,
    guard: (req, input) => ({errors: requireReason(input), patch: {hn_driver: null, hn_arrive_time: null}}),
});
/**
 * b7 (YCBS-01 §5.3, D07, D08): Lilog xuất phiếu chuyển kho TRƯỚC, báo XECA (dòng theo lô), XECA tự cấp tờ khai điện tử; tài xế xác
 * nhận SAU CÙNG — chỉ khi số thực nhận bằng số đã xuất ở mọi dòng và có ảnh hàng. Không PIN/OTP. (Trước bản "luồng đúng tròn": thủ kho
 * phải in tờ khai và tài xế phải chụp ảnh tờ khai đã ký.)
 * Xác nhận b7 = bằng chứng đã bàn giao tờ khai (tờ khai -> Đã bàn giao trong cùng transaction).
 */
def(LEG.HN_TO_SN, 'pick_up', {
    step: 7, from: [S.HN_ACCEPTED], to: S.PICKED_UP, roles: [ROLE.DRV_HN], event: 'transport_request.picked_up',
    guard: (req, input, deps) => {
        // YCBS-03 Gói J: đã báo thiếu, Lilog chưa báo số xuất kho mới (và chưa "Không đồng ý") -> chưa nhận hàng được.
        if (shortage.pending(req)){
            return {errors: [req.meta.shortage.all_zero ? 'Đã báo không có hàng nào — chờ BTCOM huỷ đơn'
                : 'Đang chờ Lilog cập nhật số xuất kho sau khi báo thiếu — chờ thủ kho xử lý, XECA sẽ cấp tờ khai mới']};
        }
        if (!(Number(req.shipped_report_no) > 0)){
            return {errors: ['Kho tổng BTCOM chưa xuất phiếu chuyển kho trên Lilog — chờ thủ kho xuất kho rồi nhận hàng']};
        }
        // Bản "luồng đúng tròn" (quyết định 1): tờ khai ĐIỆN TỬ do XECA tự cấp khi nhận báo xuất kho (lib/tokhai-auto.js; chưa có thì
        // transition cấp ngay trước bước này) — không còn chờ thủ kho in, không bắt buộc ảnh tờ khai đã ký.
        const r = checkLines(input, deps, {refLabel: 'đã xuất', overHint: OVER_SHIPPED_HINT});
        if (r.hasDiff){
            r.errors.push('Số thực nhận khác số đã xuất — dùng "Báo chênh lệch" để thủ kho điều chỉnh trên Lilog');
        }
        if (!photosOfKind(input, 'goods').length) r.errors.push('Bắt buộc ảnh hàng');
        return {errors: r.errors, lines: r.lines, docs: [{kind: 'tokhai', op: 'handed_over'}]};
    },
});
def(LEG.HN_TO_SN, 'report_pickup_diff', {
    step: 7, from: [S.HN_ACCEPTED], to: null, roles: [ROLE.DRV_HN], event: null,
    guard: (req, input, deps) => {
        if (!(Number(req.shipped_report_no) > 0)) return {errors: ['Lilog chưa báo xuất kho — chưa có số đã xuất để đối chiếu']};
        const r = checkLines(input, deps, {refLabel: 'đã xuất', overHint: OVER_SHIPPED_HINT});
        if (!r.hasDiff) r.errors.push('Không có dòng nào lệch số đã xuất');
        if (!photosOf(input).length) r.errors.push('Báo chênh lệch phải có ảnh');
        return {errors: r.errors, lines: r.lines};
    },
});
def(LEG.HN_TO_SN, 'request_handover', {
    step: 8, from: [S.PICKED_UP], to: S.AWAITING_HANDOVER, roles: [ROLE.DRV_HN], event: null,
    guard: (req, input, deps, ctx) => {
        const errors = checkGeofence(deps.geo.station, input, ctx, deps.geo.radius_m, 'điểm bàn giao tại bến');
        // Mã dẫn xuất (T4): app tài xế XECA hiện cùng mã khi ngoại tuyến; chưa có khoá (test) thì sinh ngẫu nhiên.
        const code = deps.handover_code || (/^\d{6}$/.test(String(input.handover_code || '')) ? String(input.handover_code) : newHandoverCode());
        const handover = {code, step: 8, at: deps.now.toISOString()};
        return {errors, meta: {handover}};
    },
});
def(LEG.HN_TO_SN, 'receive_handover', {
    step: 9, from: [S.AWAITING_HANDOVER], to: S.HANDED_OVER, roles: [ROLE.DRV_SN], event: 'transport_request.handed_over',
    guard: (req, input, deps) => {
        const r = checkLines(input, deps, {refLabel: 'đã nhận tại kho tổng', requirePhotoOnDiff: true});
        const expected = (req.meta && req.meta.handover && req.meta.handover.code) || deps.handover_code;
        // Mã bàn giao bắt buộc ở b9, kể cả khi hai bên cùng ngoại tuyến (YCBS-01 §5.4).
        if (isBlank(input.handover_code)) r.errors.push('Phải nhập mã bàn giao 6 số do tài xế XECA đọc');
        else if (String(input.handover_code) !== String(expected)) r.errors.push('Mã bàn giao không đúng');
        if (!photosOfKind(input, 'goods').length) r.errors.push('Bắt buộc ảnh hàng');
        // Lệch số: biên bản chênh lệch điện tử, tài xế XECA xác nhận (confirm_diff_report).
        // YCBS-03 Gói C: lệch số kiện cũng lập biên bản chênh lệch (deps.packs_info do lib/packs.js prepare đặt).
        const packsDiff = !!(deps.packs_info && deps.packs_info.diff);
        return {errors: r.errors, lines: r.lines, docs: (r.hasDiff || packsDiff) ? [{kind: 'bbcl', op: 'create', step: 9}] : []};
    },
});
def(LEG.HN_TO_SN, 'confirm_diff_report', {
    step: 9, from: [S.HANDED_OVER, S.IN_TRANSIT, S.AWAITING_STOCK_IN, S.CLOSED], to: null, roles: [ROLE.DRV_HN], event: null,
    guard: (req, input, deps) => {
        const b = deps.docs && deps.docs.bbcl9;
        if (!b || b.status !== 'pending') return {errors: ['Không có biên bản chênh lệch tại bến chờ xác nhận']};
        return {errors: [], docs: [{kind: 'bbcl', op: 'confirm', step: 9}]};
    },
});
// Giai đoạn 2 (YCBS-01 §5.4: "từ chối tại bến" làm ở tài liệu số 02) — không nằm trong role mặc định (phase: 2).
def(LEG.HN_TO_SN, 'refuse_handover', {
    step: 9, from: [S.AWAITING_HANDOVER], to: S.HANDOVER_REFUSED, roles: [ROLE.DRV_SN], event: 'transport_request.handover_refused', phase: 2,
    guard: (req, input) => {
        const errors = requireReason(input);
        if (photosOf(input).length === 0) errors.push('Từ chối nhận phải có ảnh');
        return {errors};
    },
});
def(LEG.HN_TO_SN, 'start_transit', {
    step: 10, from: [S.HANDED_OVER], to: S.IN_TRANSIT, roles: [ROLE.DRV_SN], event: null,
    guard: () => ({errors: []}),
});
def(LEG.HN_TO_SN, 'request_stock_in', {
    step: 11, from: [S.IN_TRANSIT], to: S.AWAITING_STOCK_IN, roles: [ROLE.DRV_SN], event: null,
    guard: (req, input, deps, ctx) => ({
        errors: checkGeofence(deps.geo.warehouse, input, ctx, deps.geo.radius_m, deps.geo.hub_name || 'kho trung chuyển'),
    }),
});
def(LEG.HN_TO_SN, 'stock_in', {
    step: 12, from: [S.AWAITING_STOCK_IN], to: S.CLOSED, roles: [ROLE.OPS3], event: 'transport_request.stocked_in',
    // b13: hệ thống thông báo + đóng đơn — ghi thêm mốc 13 trong cùng transaction.
    follow_up_step: 13,
    guard: stockInGuard,
});
def(LEG.HN_TO_SN, 'report_weight_diff', {
    step: 12, from: [S.AWAITING_STOCK_IN, S.CLOSED], to: null, roles: [ROLE.OPS3], event: null,
    guard: (req, input) => {
        const w = input.weight_report || {};
        const errors = [];
        if (isBlank(w.product_code)) errors.push('Chọn mã hàng cân mẫu');
        if (!(Number(w.sample_qty) > 0) || !(Number(w.sample_kg) > 0)) errors.push('Nhập số lượng cân và khối lượng cân được');
        if (!photosOf(input).length) errors.push('Phải có ảnh cân');
        return {errors, meta: {}};
    },
});

// Chặng 2: Kho trung chuyển -> bưu điện huyện (VNPOST)
def(LEG.SN_TO_POST, 'confirm', {
    step: 15, from: [S.WAITING_CONFIRM], to: S.CONFIRMED, roles: [ROLE.OPS3], event: 'transport_request.accepted',
    guard: () => ({errors: []}),
});
def(LEG.SN_TO_POST, 'reject', {
    step: 15, from: [S.WAITING_CONFIRM], to: S.REJECTED, roles: [ROLE.OPS3], event: 'transport_request.rejected',
    guard: (req, input) => ({errors: requireReason(input)}),
});
def(LEG.SN_TO_POST, 'propose_lot_change', {
    step: 15, from: [S.CONFIRMED, S.ASSIGNED], to: null, roles: [ROLE.OPS3], event: 'lot_change.proposed',
    guard: (req, input, deps) => {
        const errors = [];
        const given = Array.isArray(input.lines) ? input.lines : [];
        const valid = new Set(deps.lines.map(l => l.id));
        if (given.length === 0) errors.push('Phải chọn ít nhất 1 dòng cần đổi lô');
        for (const l of given){
            if (!valid.has(l.request_line)) errors.push(`Dòng ${l.request_line} không thuộc yêu cầu`);
            if (isBlank(l.reason)) errors.push('Mỗi dòng đề xuất đổi lô phải có lý do');
        }
        if (photosOf(input).length === 0) errors.push('Đề xuất đổi lô phải có ảnh');
        const lines = given.filter(l => valid.has(l.request_line)).map(l => {
            const line = deps.lines.find(x => x.id === l.request_line);
            return {request_line: l.request_line, qty: Number(line.qty), reason: l.reason || null,
                lot: l.suggested_lot || null, expired_date: l.suggested_expired_date || null, mfg_date: null};
        });
        return {errors, lines};
    },
});
def(LEG.SN_TO_POST, 'assign_trip', {
    step: 16, from: [S.CONFIRMED], to: S.ASSIGNED, roles: [ROLE.OPS3], event: null,
    guard: (req, input, deps) => {
        const errors = [];
        if (!input.trip || !deps.trip) return {errors: ['Phải chọn chuyến giao hợp lệ']};
        if (deps.trip.status !== 'draft') errors.push('Chuyến đã chốt, không thêm yêu cầu được');
        // Cách ly đối tác (SPEC §2c): yêu cầu và chuyến phải cùng kho trung chuyển (chuyến cũ chưa có hub thì bỏ qua).
        if (deps.trip.hub && req.hub !== deps.trip.hub) errors.push('Chuyến thuộc kho trung chuyển khác với yêu cầu');
        const cap = deps.trip.capacity_kg == null ? null : Number(deps.trip.capacity_kg);
        const after = Number(deps.trip_weight || 0) + Number(req.total_weight || 0);
        if (cap != null && cap > 0 && after > cap){
            errors.push(`Vượt tải xe: ${after} kg > ${cap} kg`);
        }
        return {errors, patch: {trip: input.trip}};
    },
});
def(LEG.SN_TO_POST, 'unassign_trip', {
    step: 16, from: [S.ASSIGNED], to: S.CONFIRMED, roles: [ROLE.OPS3], event: null,
    guard: () => ({errors: [], patch: {trip: null}, meta: {printed_at: null}}),
});
// b17 (YCBS-01 §5.7, §7.2): in phiếu xuất kho 03 liên mẫu PX — thay "Đã in phiếu giao". Thiếu dữ liệu in thì chặn.
def(LEG.SN_TO_POST, 'print_px', {
    step: 17, from: [S.ASSIGNED], to: null, roles: [ROLE.OPS3], event: null,
    guard: (req, input, deps) => {
        const errors = (deps.px_errors || []).slice();
        const cur = deps.docs && deps.docs.px;
        if (cur && cur.status !== 'printed' && cur.status !== 'cancelled'){
            errors.push('Tài xế đã nhận phiếu — không in lại được ở bước này');
        }
        if (cur && cur.status === 'printed' && isBlank(input.reason)) errors.push('In lại phải ghi lý do');
        return {errors, docs: [{kind: 'px', op: 'print'}]};
    },
});
def(LEG.SN_TO_POST, 'receive_px', {
    step: 17, from: [S.ASSIGNED], to: null, roles: [ROLE.DRV_SN], event: null,
    guard: (req, input, deps) => {
        const px = deps.docs && deps.docs.px;
        if (!px || px.status !== 'printed') return {errors: ['Vận hành chưa in phiếu xuất kho']};
        if (!isBlank(input.px_no) && String(input.px_no) !== String(px.no)) return {errors: [`Phiếu quét được (${input.px_no}) không phải phiếu ${px.no}`]};
        return {errors: [], docs: [{kind: 'px', op: 'received_by_driver'}]};
    },
});
def(LEG.SN_TO_POST, 'set_packs', {
    // YCBS-03 Gói C (quyết định 01/12/2026 lần 2): hàng xuất từ kho trung chuyển ở b17 — Vận hành đối tác nhập "Tổng số kiện thực giao"
    // (số nguyên, số kiện phải nhận ở b18). Số kiện từng dòng vẫn là số Lilog gửi. Không đổi trạng thái, không gửi Lilog.
    step: 17, from: [S.CONFIRMED, S.ASSIGNED], to: null, roles: [ROLE.OPS3], event: null,
    guard: (req, input, deps) => {
        if (!deps.packs_enabled) return {errors: ['Chưa bật số kiện (thiết lập xeca-khovan.packs.enabled)']};
        const px = deps.docs && deps.docs.px;
        if (px && !['printed', 'cancelled'].includes(px.status)) return {errors: ['Tài xế đã nhận phiếu xuất kho — không sửa số kiện được nữa']};
        if (!Object.prototype.hasOwnProperty.call(input, 'handover_packs')) return {errors: ['Nhập tổng số kiện thực giao']};
        const cur = Object.assign({}, (req.meta && req.meta.packs) || {});
        if (input.handover_packs == null){
            delete cur.handover; delete cur.handover_by; delete cur.handover_at; delete cur.handover_source;
        } else {
            Object.assign(cur, {handover: input.handover_packs, handover_source: 'xeca', handover_by: deps.actor, handover_at: deps.now.toISOString()});
        }
        return {errors: [], meta: {packs: cur}};
    },
});
def(LEG.SN_TO_POST, 'ship', {
    step: 17, from: [S.ASSIGNED], to: S.SHIPPED, roles: [ROLE.DRV_SN], event: 'transport_request.shipped',
    guard: (req, input, deps) => {
        const r = checkLines(input, deps, {refLabel: 'yêu cầu'});
        // Lô đã được BTCOM giữ đúng số (XK-0002): xuất lệch phải xử lý TRƯỚC bằng đề xuất đổi lô / báo thiếu
        // (URD b17 ngoại lệ: "Vận hành sửa lệnh trước khi tài xế xác nhận"). Lilog không xuất một phần dòng đang giữ.
        const reqQty = new Map(deps.lines.map(l => [l.id, Number(l.qty)]));
        for (const l of r.lines){
            if (l.qty !== reqQty.get(l.request_line)){
                r.errors.push('Chặng 2 phải xuất đúng số lượng lệnh — lệch thì gửi "Đề xuất đổi lô / báo thiếu" trước');
                break;
            }
        }
        const px = deps.docs && deps.docs.px;
        if (!px || px.status !== 'received_by_driver') r.errors.push('Tài xế chưa nhận phiếu xuất kho 03 liên');
        return {errors: r.errors, lines: r.lines};
    },
});
def(LEG.SN_TO_POST, 'deliver', {
    step: 18, from: [S.SHIPPED], to: S.DELIVERED, roles: [ROLE.DRV_SN], event: 'transport_request.delivered',
    guard: (req, input, deps, ctx) => {
        const r = checkLines(input, deps, {refLabel: 'đã xuất kho', requirePhotoOnDiff: true});
        if (isBlank(input.confirm_by)) r.errors.push('Phải nhập tên người nhận VNPOST');
        if (!Number.isFinite(ctx.lat) || !Number.isFinite(ctx.lng)) r.errors.push('Cần toạ độ tại bưu điện');
        const res = {errors: r.errors, lines: r.lines, charge: {kind: 'delivered'},
            meta: input.no_signature ? {no_signature: true} : undefined};
        // Bưu điện từ chối toàn bộ -> trả về kho (URD b18 ngoại lệ).
        if (r.errors.length === 0 && r.total === 0){
            res.to = S.RETURNED;
            res.event = 'transport_request.returned';
            res.charge = {kind: 'returned'};
        }
        return res;
    },
});
// b18 – bưu điện đóng cửa / không có người nhận: giữ "Đã xuất kho – đang giao" để giao lại (lượt giao lại, D12).
def(LEG.SN_TO_POST, 'delivery_failed', {
    step: 18, from: [S.SHIPPED], to: null, roles: [ROLE.DRV_SN], event: null,
    guard: (req, input, deps, ctx) => {
        const errors = requireReason(input);
        if (!Number.isFinite(ctx.lat) || !Number.isFinite(ctx.lng)) errors.push('Cần toạ độ tại bưu điện');
        if (!photosOf(input).length) errors.push('Bắt buộc ảnh tại bưu điện');
        return {errors, charge: {kind: 'failed_attempt'}};
    },
});
// b18 – phần không giao được: Vận hành đối tác bấm Trả về kho, nhập số thực về kèm ảnh; BTCOM quyết định trên Lilog (D10, D13).
def(LEG.SN_TO_POST, 'return_to_warehouse', {
    step: 18, from: [S.SHIPPED], to: S.RETURNED, roles: [ROLE.OPS3], event: 'transport_request.returned',
    guard: (req, input, deps) => {
        const r = checkLines(Object.assign({}, input, {lines: (input.lines || []).map(l => Object.assign({reason: l.reason || 'Trả về kho'}, l))}),
            deps, {refLabel: 'đã xuất kho'});
        if (!photosOf(input).length) r.errors.push('Trả về kho phải có ảnh');
        return {errors: r.errors, lines: r.lines, charge: {kind: 'returned'}};
    },
});
def(LEG.SN_TO_POST, 'complete', {
    step: 19, from: [S.DELIVERED], to: S.COMPLETED, roles: [ROLE.DRV_SN], event: 'transport_request.completed',
    guard: (req, input) => {
        const photos = photosOf(input);
        const errors = [];
        if (!photos.some(p => p.kind === 'receipt')) errors.push('Bắt buộc ảnh biên bản/phiếu giao đã ký');
        if (!photos.some(p => p.kind === 'goods')) errors.push('Bắt buộc ảnh hàng tại điểm giao');
        return {errors};
    },
});
def(LEG.SN_TO_POST, 'archive', {
    step: 20, from: [S.COMPLETED], to: S.ARCHIVED, roles: [ROLE.OPS3], event: null,
    guard: () => ({errors: [], docs: [{kind: 'px', op: 'two_returned'}]}),
});
def(LEG.SN_TO_POST, 'receive_copy3', {
    step: 20, from: [S.ARCHIVED], to: null, roles: [ROLE.OPSX], event: null,
    guard: (req, input, deps) => {
        const px = deps.docs && deps.docs.px;
        if (!px || px.status !== 'two_returned') return {errors: ['Chưa nhận 02 liên — chưa ghi nhận liên 3 được']};
        return {errors: [], docs: [{kind: 'px', op: 'copy3_received'}]};
    },
});

// Ghi chú trên đơn của Vận hành XECA (YCBS-01 §5.4, §8.2) — không đổi trạng thái.
for (const leg of [LEG.HN_TO_SN, LEG.SN_TO_POST]){
    def(leg, 'add_note', {
        step: 0, from: Object.values(S), to: null, roles: [ROLE.OPSX], event: null,
        guard: (req, input) => ({errors: isBlank(input.notes) ? ['Nhập nội dung ghi chú'] : []}),
    });
}

function getAction(leg, name){
    return ACTIONS[`${leg}:${name}`] || null;
}

function actionsFor(leg){
    return Object.values(ACTIONS).filter(a => a.leg === leg);
}

/**
 * Action khả dụng cho một yêu cầu ở trạng thái hiện tại (để UI/app hiển thị nút).
 * [roles]: chỉ lấy action mà người THƯỜNG làm thuộc các vai trò này (def.roles là mô tả — vd app tài xế chỉ hiện bước của
 *          tài xế, thông báo việc kế tiếp cho tài xế được gán); null = mọi action.
 * [permOk(def)]: có quyền của action không (ADR XK-0009 — phân quyền CHỈ theo quyền action).
 */
function availableActions(req, roles, permOk){
    return actionsFor(req.leg)
        .filter(a => a.from.includes(req.status) && (!roles || a.roles.some(r => roles.includes(r))) && (!permOk || permOk(a)))
        .map(a => a.name);
}

/**
 * Lilog còn sửa / huỷ được không (YCBS-01 §5.8): KV1 tới trước khi Lilog báo xuất kho (b7); KV2 tới trước b17 xác nhận xuất kho.
 * [req] (tuỳ chọn) có shipped_report_no: KV1 đã báo xuất kho thì khoá dù đang ở trạng thái nào.
 */
function isLocked(leg, status, req){
    if (leg === LEG.HN_TO_SN && req && Number(req.shipped_report_no) > 0) return true;
    return (LOCKED_FROM[leg] || []).includes(status) || status === S.CANCELLED;
}

/** Validate photos: [{url, kind}] */
function checkPhotos(photos){
    if (photos === undefined) return [];
    if (!Array.isArray(photos)) return ['photos phải là mảng'];
    const errors = [];
    if (photos.length > MAX_PHOTOS) errors.push(`Tối đa ${MAX_PHOTOS} ảnh mỗi thao tác`);
    for (const p of photos){
        if (!p || typeof p.url !== 'string' || !p.url) errors.push('Ảnh thiếu url');
        else if (p.kind && !PHOTO_KINDS.includes(p.kind)) errors.push(`Loại ảnh không hợp lệ: ${p.kind}`);
    }
    return errors;
}

// Trạng thái kết thúc (không còn việc cho tài xế) — dùng cho "Việc của tôi" tab Đã xong.
const TERMINAL_STATUSES = [S.CLOSED, S.COMPLETED, S.ARCHIVED, S.CANCELLED, S.REJECTED, S.HANDOVER_REFUSED, S.RETURNED];

module.exports = {
    LEG, S, STATUS_TEXT, STATUS_TEXT_TPL, statusText, ROLE, ACTIONS, PHOTO_KINDS, MAX_PHOTOS, TERMINAL_STATUSES,
    getAction, actionsFor, availableActions, isLocked, checkLines, checkGeofence, checkPhotos, handoverCode, handoverHash, isoDate,
};
