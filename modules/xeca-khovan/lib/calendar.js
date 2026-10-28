/**
 * Lịch làm việc (YCBS-01 D11, §9.2): thứ Hai – thứ Bảy, 07:00–19:00 giờ Việt Nam, trừ ngày lễ (kv_holiday, Quản trị nhập).
 * Giờ hệ thống là Asia/Ho_Chi_Minh (config/ đặt process.env.TZ) nên Date cục bộ = giờ Việt Nam.
 */
const WORK_START_H = 7;
const WORK_END_H = 19;
const CACHE_MS = 10 * 60 * 1000;

let cache = {at: 0, days: new Set()};

function ymd(d){
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Ngày lễ (Set 'YYYY-MM-DD'), cache 10 phút. Bảng chưa có (42P01) thì coi như không có ngày lễ. */
async function holidays(pool){
    if (Date.now() - cache.at < CACHE_MS) return cache.days;
    try {
        const rs = await pool.query("SELECT to_char(day, 'YYYY-MM-DD') AS d FROM kv_holiday");
        cache = {at: Date.now(), days: new Set(rs.rows.map(r => r.d))};
    } catch (e){
        if (e.code !== '42P01') throw e;
        cache = {at: Date.now(), days: new Set()};
    }
    return cache.days;
}

function invalidate(){
    cache = {at: 0, days: new Set()};
}

function isWorkingDay(day, holidaySet){
    return day.getDay() !== 0 && !(holidaySet && holidaySet.has(ymd(day)));
}

/** Số ms làm việc giữa start và end. */
function workingMsBetween(start, end, holidaySet){
    const s = new Date(start).getTime();
    const e = new Date(end).getTime();
    if (e <= s) return 0;
    let total = 0;
    const day = new Date(s);
    day.setHours(0, 0, 0, 0);
    while (day.getTime() < e){
        if (isWorkingDay(day, holidaySet)){
            const ws = new Date(day); ws.setHours(WORK_START_H, 0, 0, 0);
            const we = new Date(day); we.setHours(WORK_END_H, 0, 0, 0);
            const a = Math.max(s, ws.getTime());
            const b = Math.min(e, we.getTime());
            if (b > a) total += b - a;
        }
        day.setDate(day.getDate() + 1);
    }
    return total;
}

/** Thời điểm sau [ms] giờ làm việc kể từ start (vd 18:00 thứ Bảy + 2 giờ -> 08:00 thứ Hai). */
function addWorkingMs(start, ms, holidaySet){
    let t = new Date(start).getTime();
    let left = ms;
    for (let guard = 0; guard < 400 && left > 0; guard++){
        const day = new Date(t);
        day.setHours(0, 0, 0, 0);
        const ws = new Date(day); ws.setHours(WORK_START_H, 0, 0, 0);
        const we = new Date(day); we.setHours(WORK_END_H, 0, 0, 0);
        if (isWorkingDay(day, holidaySet) && t < we.getTime()){
            const from = Math.max(t, ws.getTime());
            const avail = we.getTime() - from;
            if (left <= avail) return new Date(from + left);
            left -= avail;
        }
        const next = new Date(day);
        next.setDate(next.getDate() + 1);
        t = next.getTime();
    }
    return new Date(t);
}

/** Số ngày làm việc trọn vẹn đã qua từ start tới now (dùng cho mốc "02 ngày làm việc", D10). */
function workingDaysBetween(start, now, holidaySet){
    return workingMsBetween(start, now, holidaySet) / ((WORK_END_H - WORK_START_H) * 3600 * 1000);
}

module.exports = {holidays, invalidate, isWorkingDay, workingMsBetween, addWorkingMs, workingDaysBetween, WORK_START_H, WORK_END_H};
