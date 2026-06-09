/**
 * Tổng hợp chấm công (timesheet) — logic thuần (E-BE-8B). Không phụ thuộc DB.
 * Tính Vào đầu / Ra cuối / Trễ / Sớm / T.Giờ / Công theo ca làm việc.
 * Giờ HIỂN THỊ luôn theo GMT+7 (Asia/Ho_Chi_Minh) — cố định bằng utcOffset,
 * KHÔNG phụ thuộc TZ của container (Docker mặc định UTC sẽ làm lệch -7h).
 */
const moment = require('moment');

// GMT+7 (Asia/Ho_Chi_Minh) không có DST → offset cố định, an toàn không cần tzdata.
const TZ_OFFSET_MIN = 420;

/** moment của timestamp, ép về giờ địa phương GMT+7 để format/lấy giờ-phút. */
function local(ts) {
    return moment(ts).utcOffset(TZ_OFFSET_MIN);
}

/** Mốc đầu ngày 'YYYY-MM-DD' theo GMT+7 → Date (UTC instant) để query DB. */
function localDayStartUtc(dateStr) {
    return moment.utc(dateStr, 'YYYY-MM-DD').subtract(TZ_OFFSET_MIN, 'minutes').toDate();
}

/** Mốc cuối ngày 'YYYY-MM-DD' theo GMT+7 (23:59:59.999) → Date (UTC instant). */
function localDayEndUtc(dateStr) {
    return moment.utc(dateStr, 'YYYY-MM-DD').add(1, 'day').subtract(TZ_OFFSET_MIN, 'minutes').subtract(1, 'ms').toDate();
}

/** 'HH:mm' → số phút từ 00:00. */
function hmToMin(hm) {
    if (!hm || typeof hm !== 'string') return 0;
    const [h, m] = hm.split(':').map((x) => parseInt(x, 10));
    return (h || 0) * 60 + (m || 0);
}

/** số phút → 'h:mm' (vd 485 → '8:05'). */
function formatHM(min) {
    const v = Math.max(0, Math.round(min || 0));
    return Math.floor(v / 60) + ':' + String(v % 60).padStart(2, '0');
}

/** phút trong ngày của 1 timestamp (giờ địa phương GMT+7). */
function minutesOfDay(ts) {
    const m = local(ts);
    return m.hours() * 60 + m.minutes();
}

/** T7 (6) / CN (7). */
function isWeekend(date) {
    const d = moment(date).isoWeekday();
    return d === 6 || d === 7;
}

/**
 * Tổng hợp 1 ngày của 1 NV từ các bản ghi rt.attendance (type shift) trong ngày + ca.
 * @param {Array} rows [{check_in_at, check_out_at, worked_minutes}]
 * @param {object} shift { start:'08:00', end:'17:00', workday_minutes:480 }
 * @returns {object|null} { check_in, check_out, late_min, early_min, worked_min, cong } hoặc null nếu không có dữ liệu
 */
function computeDayMetrics(rows, shift) {
    const list = (rows || []).filter((r) => r && (r.check_in_at || r.check_out_at));
    if (!list.length) return null;
    const cins = list.map((r) => r.check_in_at).filter(Boolean).sort((a, b) => moment(a).valueOf() - moment(b).valueOf());
    const couts = list.map((r) => r.check_out_at).filter(Boolean).sort((a, b) => moment(a).valueOf() - moment(b).valueOf());
    const vaoDau = cins[0] || null;
    const raCuoi = couts.length ? couts[couts.length - 1] : null;
    const worked = list.reduce((s, r) => s + (Number(r.worked_minutes) || 0), 0);
    const startMin = hmToMin(shift && shift.start);
    const endMin = hmToMin(shift && shift.end);
    const workday = (shift && shift.workday_minutes) || 0;
    const late = vaoDau ? Math.max(0, minutesOfDay(vaoDau) - startMin) : 0;
    const early = raCuoi ? Math.max(0, endMin - minutesOfDay(raCuoi)) : 0;
    return {
        check_in: vaoDau,
        check_out: raCuoi,
        late_min: late,
        early_min: early,
        worked_min: worked,
        cong: workday > 0 ? Math.round((worked / workday) * 100) / 100 : 0,
    };
}

/** Danh sách ngày 'YYYY-MM-DD' trong kỳ [from,to] (kèm cờ weekend). */
function daysInRange(from, to) {
    const out = [];
    let cur = moment(from).startOf('day');
    const end = moment(to).startOf('day');
    let guard = 0;
    while (cur.isSameOrBefore(end) && guard < 400) {
        const ds = cur.format('YYYY-MM-DD');
        out.push({ date: ds, weekday: cur.isoWeekday(), weekend: isWeekend(ds) });
        cur = cur.add(1, 'day');
        guard += 1;
    }
    return out;
}

module.exports = { hmToMin, formatHM, minutesOfDay, isWeekend, computeDayMetrics, daysInRange, local, localDayStartUtc, localDayEndUtc, TZ_OFFSET_MIN };
