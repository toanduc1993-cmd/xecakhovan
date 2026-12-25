/**
 * Quy tắc nhắc và cảnh báo (YCBS-01 §9.3, SPEC-ycbs01 §10.3). Hàm thuần — job SLA trong worker.js gọi evaluate().
 * Giờ làm việc theo lib/calendar.js (thứ Hai – thứ Bảy 07:00–19:00, trừ ngày lễ). Mốc "đang về kho quá 18 giờ" và các mốc tính
 * theo phút tính liên tục (D11).
 *
 * Mỗi cảnh báo gửi một lần cho mỗi (yêu cầu, quy tắc, mốc) — bảng kv_alert (worker.runSla). milestone mặc định = thời điểm vào
 * trạng thái hiện tại (vào lại trạng thái thì nhắc lại); quy tắc nhắc hằng ngày dùng ngày làm milestone.
 * targets: nhóm Telegram nhận — xeca (nhóm XECA), hub (nhóm kho), btcom (nhóm chủ hàng); driver: thông báo đẩy tài xế đối tác.
 */
const {S, LEG} = require('./state-machine');
const calendar = require('./calendar');

const HOUR = 3600 * 1000;
const MINUTE = 60 * 1000;
const DAY_WORK = (calendar.WORK_END_H - calendar.WORK_START_H) * HOUR;

const statusAt = r => (r.meta && r.meta.status_at) || r.updated_at;
const fmtHours = h => String(h).replace('.', ',');
const shortage = require('./shortage');
const waitingShortage = mode => r => shortage.pending(r) && !r.meta.shortage.all_zero && r.meta.shortage.mode === mode;

const RULES = [
    {id: 'confirm_remind', working: true, limit_ms: 2 * HOUR, targets: ['hub'],
        applies: r => r.status === S.WAITING_CONFIRM, text: 'Chờ đối tác xác nhận quá 2 giờ làm việc'},
    {id: 'confirm_alert', working: true, limit_ms: 4 * HOUR, targets: ['hub', 'xeca'],
        applies: r => r.status === S.WAITING_CONFIRM, text: 'CẢNH BÁO: đối tác chưa xác nhận sau 4 giờ làm việc — XECA liên hệ'},
    {id: 'schedule_remind', working: true, limit_ms: 2 * HOUR, targets: ['hub', 'driver'],
        applies: r => r.leg === LEG.HN_TO_SN && r.status === S.CONFIRMED, text: 'Tài xế đối tác chưa chốt lịch nhận sau 2 giờ làm việc'},
    {id: 'assign_remind', working: true, limit_ms: 2 * HOUR, targets: ['xeca'],
        applies: r => r.leg === LEG.HN_TO_SN && r.status === S.SCHEDULED, text: 'Chưa phân công tài xế XECA sau 2 giờ làm việc'},
    {id: 'assign_alert', working: true, limit_ms: 4 * HOUR, targets: ['xeca'],
        applies: r => r.leg === LEG.HN_TO_SN && r.status === S.SCHEDULED, text: 'CẢNH BÁO: chưa phân công tài xế XECA sau 4 giờ làm việc'},
    // Bản "luồng đúng tròn": bỏ nhắc "đã xuất kho 15 phút nhưng chưa in tờ khai" (tokhai_15m) — tờ khai điện tử được cấp ngay khi nhận
    // báo xuất kho, in là tuỳ chọn.
    {id: 'handover_30m', working: false, limit_ms: 30 * MINUTE, targets: ['xeca', 'hub'],
        since: r => r.pickup_time, milestone: r => `pickup-${new Date(r.pickup_time).toISOString()}`,
        applies: r => r.leg === LEG.HN_TO_SN && [S.PICKED_UP, S.AWAITING_HANDOVER].includes(r.status) && r.pickup_time,
        text: 'Quá giờ hẹn nhận tại bến 30 phút'},
    // YCBS-03 Gói J: báo thiếu ở b7 mà Lilog chưa cập nhật số xuất kho — 15 phút (thủ kho duyệt) / 5 phút (tự động), một lần mỗi lần báo.
    {id: 'shortage_wait_approve', working: false, limit_ms: shortage.WAIT_MS.approve, targets: ['xeca', 'btcom'],
        since: r => r.meta.shortage.at, milestone: r => `shortage-${r.meta.shortage.at}`, applies: waitingShortage('approve'),
        text: 'Tài xế XECA báo thiếu tại kho tổng 15 phút, thủ kho chưa duyệt nhập lại trên Lilog — xe đang chờ'},
    {id: 'shortage_wait_auto', working: false, limit_ms: shortage.WAIT_MS.auto, targets: ['xeca', 'btcom'],
        since: r => r.meta.shortage.at, milestone: r => `shortage-${r.meta.shortage.at}`, applies: waitingShortage('auto'),
        text: 'Tài xế XECA báo thiếu tại kho tổng 5 phút, Lilog chưa cập nhật số xuất kho — kiểm lỗi tích hợp'},
    // Đợt B (Q2): ngưỡng theo thiết lập xeca-khovan.sla.transit_hours (lib/auto-transit.js; chưa đặt: 18 giờ, bật bước 10 tự động: 24 giờ).
    // Bước 10 tự động: "Đang về kho" bắt đầu ngay lúc nhận ở bến nên đếm từ lúc nhận ở bến. Mã quy tắc giữ nguyên (không nhắc lặp).
    {id: 'transit_18h', working: false, limit_ms: 18 * HOUR, targets: ['xeca', 'hub'],
        limitOf: o => (o.transitHours || 18) * HOUR, textOf: o => `Đang về kho quá ${fmtHours(o.transitHours || 18)} giờ`,
        applies: r => r.status === S.IN_TRANSIT, text: 'Đang về kho quá 18 giờ'},
    {id: 'two_copies_2d', working: true, limit_ms: 2 * DAY_WORK, targets: ['hub', 'xeca'],
        applies: r => r.leg === LEG.SN_TO_POST && r.status === S.COMPLETED, text: 'Hoàn tất giao 2 ngày làm việc nhưng chưa nhận 02 liên'},
    {id: 'returned_1d', working: true, limit_ms: DAY_WORK, targets: ['btcom', 'xeca'],
        applies: r => r.leg === LEG.SN_TO_POST && r.status === S.RETURNED,
        text: 'Hàng trả về kho 1 ngày làm việc chưa có quyết định của BTCOM (hạn 02 ngày làm việc — D10)'},
    // Đối tác từ chối quá 02 ngày làm việc chưa được huỷ / gửi lại trên Lilog: nhắc BTCOM + XECA mỗi ngày làm việc một lần (YCBS-03 Gói H,
    // quyết định 5). Lilog gửi lại -> "Chờ xác nhận", huỷ -> "Đã huỷ": không còn ở rejected nên tự dừng.
    {id: 'rejected_daily', working: true, limit_ms: 2 * DAY_WORK, targets: ['btcom', 'xeca'], daily: true,
        applies: r => r.status === S.REJECTED,
        text: 'Đơn bị đối tác từ chối quá 02 ngày làm việc chưa được huỷ hoặc gửi lại — BTCOM xử lý trên Lilog (Vận chuyển → XECA → Vận đơn gửi XECA)'},
    // Thiếu hạn dùng sau nhập kho: nhắc nhóm BTCOM hằng ngày tới khi Lilog báo lại (YCBS-01 §5.5).
    {id: 'missing_expiry_daily', working: false, limit_ms: 0, targets: ['btcom', 'xeca'], daily: true,
        applies: r => r.leg === LEG.HN_TO_SN && r.status === S.CLOSED && Number(r.missing_expiry_lines) > 0,
        text: 'Dòng hàng thiếu hạn sử dụng — BTCOM bổ sung trên Lilog'},
];

function vnDay(d){
    return new Date(new Date(d).getTime() + 7 * HOUR).toISOString().slice(0, 10);
}

/**
 * @param {object} req kv_request (+ has_tokhai, missing_expiry_lines do worker nạp)
 * @param {Date} now
 * @param {Set<string>} [holidays]
 * @param {{transitHours?: number}} [opts] ngưỡng theo thiết lập (worker đọc)
 * @returns {Array<{rule, milestone, text, targets}>}
 */
function evaluate(req, now, holidays, opts = {}){
    const due = [];
    for (const base of RULES){
        const rule = base.limitOf ? Object.assign({}, base, {limit_ms: base.limitOf(opts), text: base.textOf(opts)}) : base;
        if (!rule.applies(req)) continue;
        if (rule.daily){
            // Nhắc trong giờ làm việc, mỗi ngày một lần; có limit_ms thì chỉ từ khi quá hạn (vd 02 ngày làm việc kể từ lúc vào trạng thái).
            if (!calendar.isWorkingDay(now, holidays) || now.getHours() < calendar.WORK_START_H || now.getHours() >= calendar.WORK_END_H) continue;
            if (rule.limit_ms > 0){
                const since = new Date(rule.since ? rule.since(req) : statusAt(req));
                if (Number.isNaN(since.getTime())) continue;
                const elapsed = rule.working ? calendar.workingMsBetween(since, now, holidays) : now.getTime() - since.getTime();
                if (elapsed < rule.limit_ms) continue;
            }
            due.push({rule: rule.id, milestone: `day-${vnDay(now)}`, text: rule.text, targets: rule.targets});
            continue;
        }
        const since = new Date(rule.since ? rule.since(req) : statusAt(req));
        if (Number.isNaN(since.getTime())) continue;
        const elapsed = rule.working ? calendar.workingMsBetween(since, now, holidays) : now.getTime() - since.getTime();
        if (elapsed >= rule.limit_ms){
            const milestone = rule.milestone ? rule.milestone(req) : `${req.status}-${since.toISOString()}`;
            due.push({rule: rule.id, milestone, text: rule.text, targets: rule.targets});
        }
    }
    return due;
}

const SLA_STATUSES = [...new Set([S.WAITING_CONFIRM, S.CONFIRMED, S.SCHEDULED, S.HN_ACCEPTED, S.PICKED_UP, S.AWAITING_HANDOVER,
    S.IN_TRANSIT, S.COMPLETED, S.RETURNED, S.CLOSED, S.REJECTED])];

// Tương thích tên cũ: workingMsBetween không ngày lễ.
const workingMsBetween = (start, end) => calendar.workingMsBetween(start, end);

module.exports = {evaluate, RULES, SLA_STATUSES, workingMsBetween};
