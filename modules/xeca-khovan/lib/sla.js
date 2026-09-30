/**
 * Quy tắc SLA (SPEC mục 7, URD 6.5). Hàm thuần — job SLA trong worker.js gọi evaluate().
 * Giờ làm việc 07:00–19:00 theo giờ hệ thống (process.env.TZ = Asia/Ho_Chi_Minh, đặt ở config/).
 */
const {S, LEG} = require('./state-machine');

const WORK_START_H = 7;
const WORK_END_H = 19;
const HOUR = 3600 * 1000;
const MINUTE = 60 * 1000;

/** Số ms làm việc (07:00–19:00 mỗi ngày) giữa start và end. */
function workingMsBetween(start, end){
    const s = new Date(start).getTime();
    const e = new Date(end).getTime();
    if (e <= s) return 0;
    let total = 0;
    // duyệt theo ngày — tối đa vài chục vòng cho khoảng thời gian thực tế
    const day = new Date(s);
    day.setHours(0, 0, 0, 0);
    while (day.getTime() < e){
        const ws = new Date(day); ws.setHours(WORK_START_H, 0, 0, 0);
        const we = new Date(day); we.setHours(WORK_END_H, 0, 0, 0);
        const a = Math.max(s, ws.getTime());
        const b = Math.min(e, we.getTime());
        if (b > a) total += b - a;
        day.setDate(day.getDate() + 1);
    }
    return total;
}

/**
 * Quy tắc: {id, applies(req), since(req) -> Date, limit_ms, working: bool, level, text}
 * since = thời điểm vào trạng thái hiện tại (status_at do transition ghi vào meta).
 */
const RULES = [
    {id: 'confirm_2h', level: 'remind', working: true, limit_ms: 2 * HOUR,
        applies: r => r.status === S.WAITING_CONFIRM, text: 'Sao Nghệ chưa xác nhận sau 2 giờ làm việc'},
    {id: 'confirm_4h', level: 'alert', working: true, limit_ms: 4 * HOUR,
        applies: r => r.status === S.WAITING_CONFIRM, text: 'Sao Nghệ chưa xác nhận sau 4 giờ làm việc — XECA liên hệ'},
    {id: 'schedule_2h', level: 'remind', working: true, limit_ms: 2 * HOUR,
        applies: r => r.leg === LEG.HN_TO_SN && r.status === S.CONFIRMED, text: 'Tài xế Sao Nghệ chưa chốt lịch nhận sau 2 giờ'},
    {id: 'handover_30m', level: 'alert', working: false, limit_ms: 30 * MINUTE,
        applies: r => r.status === S.AWAITING_HANDOVER, text: 'Chờ bàn giao tại bến quá 30 phút'},
    {id: 'transit_18h', level: 'alert', working: false, limit_ms: 18 * HOUR,
        applies: r => r.status === S.IN_TRANSIT, text: 'Xe khách chưa về kho sau 18 giờ'},
    {id: 'archive_2d', level: 'alert', working: false, limit_ms: 48 * HOUR,
        applies: r => r.status === S.COMPLETED, text: 'Chưa nộp biên bản sau 2 ngày'},
];

/**
 * @param {object} req kv_request (có meta.status_at, meta.sla)
 * @param {Date} now
 * @returns {Array<{rule, text, level}>} các cảnh báo cần gửi (chưa gửi trước đó cho trạng thái này)
 */
function evaluate(req, now){
    const meta = req.meta || {};
    const since = meta.status_at ? new Date(meta.status_at) : new Date(req.updated_at);
    const sent = (meta.sla && meta.sla[req.status]) || [];
    const due = [];
    for (const rule of RULES){
        if (!rule.applies(req) || sent.includes(rule.id)) continue;
        const elapsed = rule.working ? workingMsBetween(since, now) : now.getTime() - since.getTime();
        if (elapsed >= rule.limit_ms){
            due.push({rule: rule.id, text: rule.text, level: rule.level});
        }
    }
    return due;
}

module.exports = {workingMsBetween, evaluate, RULES};
