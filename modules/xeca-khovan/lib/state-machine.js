/**
 * State machine yêu cầu vận chuyển — NGUỒN DUY NHẤT cho trạng thái và điều kiện chuyển
 * (ADR XK-0004, SPEC mục 3). File này thuần (không DB) để test được toàn bộ quy tắc.
 *
 * Mỗi action: {leg, step, from[], to, roles[], event, guard(req, input, deps) -> {errors, patch, lines, ...}}
 *  - to = null: action không đổi trạng thái (chỉ ghi mốc + sự kiện).
 *  - guard trả về errors (mảng chuỗi) — rỗng nghĩa là hợp lệ.
 *
 * deps (do lib/transition.js nạp): {lines, ref_qty: Map(line_id -> qty mốc tham chiếu), trip,
 *   trip_weight, geo: {station, warehouse, radius_m}, now: Date, is_driver: bool}
 */
const crypto = require('crypto');
const {distanceMeters} = require('./geo');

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

const STATUS_TEXT = {
    waiting_confirm: 'Chờ đối tác xác nhận',
    confirmed: 'Đối tác đã xác nhận',
    rejected: 'Đối tác từ chối',
    scheduled: 'Đã có lịch nhận',
    hn_assigned: 'Đã phân công tài xế XECA',
    hn_accepted: 'Tài xế XECA đã nhận việc',
    picked_up: 'Đang chuyển ra bến',
    awaiting_handover: 'Chờ đối tác nhận tại bến',
    handed_over: 'Đối tác đã nhận tại bến',
    handover_refused: 'Từ chối nhận tại bến',
    in_transit: 'Đang về kho trung chuyển',
    awaiting_stock_in: 'Chờ nhập kho',
    closed: 'Đã nhập kho trung chuyển',
    assigned: 'Đã gán tài xế giao',
    shipped: 'Đã xuất kho – đang giao',
    delivered: 'Đã giao – chờ biên bản',
    returned: 'Trả về kho',
    completed: 'Hoàn tất',
    archived: 'Đã lưu biên bản',
    cancelled: 'Đã huỷ',
};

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

const PHOTO_KINDS = ['goods', 'receipt', 'damage', 'other'];
const HOUR = 3600 * 1000;
const MINUTE = 60 * 1000;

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
            errors.push(`Dòng ${line.product_code}: ${qty} vượt số ${opts.refLabel || 'yêu cầu'} ${ref}`);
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
        return {errors, patch: {sn_driver: input.sn_driver}};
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
        return {errors, patch: {sn_driver: input.sn_driver, pickup_time: null}};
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
        if (t.getTime() < deps.now.getTime() + 4 * HOUR){
            errors.push('Giờ nhận phải sau thời điểm hiện tại ít nhất 4 giờ');
        }
        if (req.requested_date){
            const want = new Date(req.requested_date);
            const dayMs = 24 * HOUR;
            const diffDays = Math.floor((startOfDay(t) - startOfDay(want)) / dayMs);
            if (Math.abs(diffDays) > 1 && isBlank(input.reason)){
                errors.push('Ngày nhận lệch quá 1 ngày so với ngày mong muốn: phải ghi lý do');
            }
        }
        return {errors, patch: {pickup_time: t.toISOString()}};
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
        } else if (req.pickup_time && t.getTime() > new Date(req.pickup_time).getTime() - 30 * MINUTE){
            errors.push('Giờ có mặt tại bến phải sớm hơn giờ tài xế đối tác nhận ít nhất 30 phút');
        }
        return {errors, patch: {hn_driver: input.hn_driver, hn_arrive_time: t ? t.toISOString() : null}};
    },
});
def(LEG.HN_TO_SN, 'accept_hn', {
    step: 6, from: [S.HN_ASSIGNED], to: S.HN_ACCEPTED, roles: [ROLE.DRV_HN], event: null,
    guard: () => ({errors: []}),
});
def(LEG.HN_TO_SN, 'decline_hn', {
    step: 6, from: [S.HN_ASSIGNED], to: S.SCHEDULED, roles: [ROLE.DRV_HN], event: null,
    guard: (req, input) => ({errors: requireReason(input), patch: {hn_driver: null, hn_arrive_time: null}}),
});
def(LEG.HN_TO_SN, 'pick_up', {
    step: 7, from: [S.HN_ACCEPTED], to: S.PICKED_UP, roles: [ROLE.DRV_HN], event: 'transport_request.picked_up',
    guard: (req, input, deps) => {
        const r = checkLines(input, deps, {refLabel: 'yêu cầu'});
        if (photosOf(input).length === 0) r.errors.push('Bắt buộc ít nhất 1 ảnh lô hàng đã lên xe');
        if (!['pin', 'otp', 'signature'].includes(input.confirm_method)){
            r.errors.push('Thiếu xác nhận của thủ kho BTCOM (PIN/OTP/chữ ký)');
        }
        if (isBlank(input.confirm_by)) r.errors.push('Thiếu tên thủ kho BTCOM xác nhận');
        return {errors: r.errors, lines: r.lines};
    },
});
def(LEG.HN_TO_SN, 'request_handover', {
    step: 8, from: [S.PICKED_UP], to: S.AWAITING_HANDOVER, roles: [ROLE.DRV_HN], event: null,
    guard: (req, input, deps, ctx) => {
        const errors = checkGeofence(deps.geo.station, input, ctx, deps.geo.radius_m, 'điểm bàn giao tại bến');
        // App tự sinh mã (hiện được cả khi ngoại tuyến, SPEC §6.3); không gửi thì server sinh.
        const code = /^\d{6}$/.test(String(input.handover_code || '')) ? String(input.handover_code) : newHandoverCode();
        const handover = {code, step: 8, at: deps.now.toISOString()};
        return {errors, meta: {handover}};
    },
});
def(LEG.HN_TO_SN, 'receive_handover', {
    step: 9, from: [S.AWAITING_HANDOVER], to: S.HANDED_OVER, roles: [ROLE.DRV_SN], event: 'transport_request.handed_over',
    guard: (req, input, deps) => {
        const r = checkLines(input, deps, {refLabel: 'đã nhận tại kho tổng', requirePhotoOnDiff: true});
        const expected = req.meta && req.meta.handover && req.meta.handover.code;
        if (!isBlank(input.handover_code) && String(input.handover_code) !== String(expected)){
            r.errors.push('Mã bàn giao không đúng');
        }
        return {errors: r.errors, lines: r.lines};
    },
});
def(LEG.HN_TO_SN, 'refuse_handover', {
    step: 9, from: [S.AWAITING_HANDOVER], to: S.HANDOVER_REFUSED, roles: [ROLE.DRV_SN], event: 'transport_request.handover_refused',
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
    guard: (req, input, deps) => {
        const r = checkLines(input, deps, {refLabel: 'đã nhận tại bến', requirePhotoOnDiff: true, requireLot: true});
        return {errors: r.errors, lines: r.lines};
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
def(LEG.SN_TO_POST, 'mark_printed', {
    step: 17, from: [S.ASSIGNED], to: null, roles: [ROLE.OPS3], event: null,
    guard: (req, input, deps) => ({errors: [], meta: {printed_at: deps.now.toISOString()}}),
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
        if (!(req.meta && req.meta.printed_at)) r.errors.push('Vận hành chưa in phiếu giao');
        return {errors: r.errors, lines: r.lines};
    },
});
def(LEG.SN_TO_POST, 'deliver', {
    step: 18, from: [S.SHIPPED], to: S.DELIVERED, roles: [ROLE.DRV_SN], event: 'transport_request.delivered',
    guard: (req, input, deps, ctx) => {
        const r = checkLines(input, deps, {refLabel: 'đã xuất kho'});
        if (isBlank(input.confirm_by)) r.errors.push('Phải nhập tên người nhận VNPOST');
        if (!Number.isFinite(ctx.lat) || !Number.isFinite(ctx.lng)) r.errors.push('Cần toạ độ tại bưu điện');
        const res = {errors: r.errors, lines: r.lines};
        // Bưu điện từ chối toàn bộ -> trả về kho (URD b18 ngoại lệ).
        if (r.errors.length === 0 && r.total === 0){
            res.to = S.RETURNED;
            res.event = 'transport_request.returned';
        }
        return res;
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
    guard: () => ({errors: []}),
});

function startOfDay(d){
    const x = new Date(d);
    x.setHours(0, 0, 0, 0);
    return x.getTime();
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

function isLocked(leg, status){
    return (LOCKED_FROM[leg] || []).includes(status) || status === S.CANCELLED;
}

/** Validate photos: [{url, kind}] */
function checkPhotos(photos){
    if (photos === undefined) return [];
    if (!Array.isArray(photos)) return ['photos phải là mảng'];
    const errors = [];
    for (const p of photos){
        if (!p || typeof p.url !== 'string' || !p.url) errors.push('Ảnh thiếu url');
        else if (p.kind && !PHOTO_KINDS.includes(p.kind)) errors.push(`Loại ảnh không hợp lệ: ${p.kind}`);
    }
    return errors;
}

// Trạng thái kết thúc (không còn việc cho tài xế) — dùng cho "Việc của tôi" tab Đã xong.
const TERMINAL_STATUSES = [S.CLOSED, S.COMPLETED, S.ARCHIVED, S.CANCELLED, S.REJECTED, S.HANDOVER_REFUSED, S.RETURNED];

module.exports = {
    LEG, S, STATUS_TEXT, ROLE, ACTIONS, PHOTO_KINDS, TERMINAL_STATUSES,
    getAction, actionsFor, availableActions, isLocked, checkLines, checkGeofence, checkPhotos,
};
