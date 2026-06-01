/**
 * Tổng hợp báo cáo đi tuyến — logic thuần (E-BE-9). Nhận record thô → dòng báo cáo.
 * Thay thế các báo cáo DMS ngoài: timesheets, visitsheets, summaryOrderSales.
 */
const { diffMinutes } = require('./time');

/** Chấm công: gom theo nhân viên → số ca, tổng phút làm, số ngày nghỉ. */
function aggregateAttendance(rows) {
    const by = {};
    for (const r of rows || []) {
        const k = r.saleman;
        if (!by[k]) by[k] = { saleman: k, shifts: 0, total_worked_minutes: 0, leave_days: 0 };
        if (r.type === 'leave') {
            by[k].leave_days += 1;
        } else {
            by[k].shifts += 1;
            by[k].total_worked_minutes += r.worked_minutes || (r.check_in_at && r.check_out_at ? diffMinutes(r.check_in_at, r.check_out_at) : 0);
        }
    }
    return Object.values(by);
}

/** Viếng thăm: gom theo nhân viên → số lượt, số hoàn tất, tổng/ TB thời lượng. */
function aggregateVisits(rows) {
    const by = {};
    for (const r of rows || []) {
        const k = r.saleman;
        if (!by[k]) by[k] = { saleman: k, visits: 0, done: 0, total_minutes: 0 };
        by[k].visits += 1;
        if (r.status === 2) by[k].done += 1;
        by[k].total_minutes += r.duration_minutes || 0;
    }
    return Object.values(by).map((v) => ({
        ...v,
        avg_minutes: v.done > 0 ? Math.round(v.total_minutes / v.done) : 0,
    }));
}

/** Tổng hợp bán hàng: gom theo người tạo → số đơn + doanh số. */
function summarizeSales(rows, keyField = 'created_by') {
    const by = {};
    for (const r of rows || []) {
        const k = r[keyField];
        if (!by[k]) by[k] = { saleman: k, orders: 0, revenue: 0 };
        by[k].orders += 1;
        by[k].revenue += Number(r.total_cost) || 0;
    }
    return Object.values(by);
}

module.exports = { aggregateAttendance, aggregateVisits, summarizeSales };
