/**
 * Tổng hợp báo cáo đi tuyến — logic thuần (E-BE-9). Nhận record thô → dòng báo cáo.
 * Thay thế các báo cáo DMS ngoài: timesheets, visitsheets, summaryOrderSales.
 */
const moment = require('moment');
const { diffMinutes } = require('./time');

// moment().day(): 0=Chủ nhật .. 6=Thứ bảy
const WEEKDAY_VN = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

/** Thứ trong tuần kiểu VN từ ngày (rỗng nếu không có/không hợp lệ). */
function weekdayVn(date) {
    if (!date) return '';
    const d = moment(date);
    return d.isValid() ? (WEEKDAY_VN[d.day()] || '') : '';
}

/** Phút → "H:MM" (vd 13 → "0:13", 130 → "2:10"). Rỗng nếu không hợp lệ. */
function hoursMinutes(minutes) {
    if (minutes === null || minutes === undefined || minutes === '') return '';
    const m = Number(minutes);
    if (!Number.isFinite(m) || m < 0) return '';
    const total = Math.round(m);
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** photos[] phần tử có thể là string file_id hoặc object {file_id|url|id}. Trả file_id/url. */
function photoIdOf(p) {
    if (!p) return '';
    if (typeof p === 'string') return p;
    return p.file_id || p.url || p.id || '';
}

/** Ghép URL ảnh từ base + file_id. Đã là URL/đường dẫn tuyệt đối → giữ nguyên. */
function photoUrl(base, fileId) {
    if (!fileId) return '';
    if (/^https?:\/\//.test(fileId)) return fileId;
    if (!base) return fileId;
    return `${String(base).replace(/\/$/, '')}/${String(fileId).replace(/^\//, '')}`;
}

// "Loại KH" + "Liên hệ" CHƯA đưa vào báo cáo (hệ thống chưa thu thập — chốt 2026-06-15).
const VISIT_DETAIL_COLUMNS = [
    'STT', 'Nhân viên', 'Ngày', 'Thứ',
    'Mã KH', 'Tên KH', 'Nhóm KH', 'SĐT', 'Địa chỉ',
    'Check in', 'Check out', 'Số giờ', 'Địa chỉ checkin',
    'Ảnh 1', 'Ảnh 2', 'Ảnh 3', 'Ảnh 4',
];

/**
 * Báo cáo chi tiết viếng thăm — 1 dòng / 1 lượt. Logic thuần.
 * @param {object[]} visits rt.visit đã join saleman.name + customer.code/name/contact_number/address_raw
 * @param {object} ctx
 *   - displayPhotosByVisit {visitId: [fileId..]} ảnh trưng bày theo visit
 *   - groupsByCustomer {customerId: 'Nhóm A, Nhóm B'} nhóm KH (sale.customer.group)
 *   - photoBase string base URL ghép link ảnh
 * @returns {object[]} mỗi phần tử khoá theo VISIT_DETAIL_COLUMNS
 */
function buildVisitDetailRows(visits, ctx = {}) {
    const dpByVisit = ctx.displayPhotosByVisit || {};
    const grpByCust = ctx.groupsByCustomer || {};
    const base = ctx.photoBase || '';
    return (visits || []).map((v, i) => {
        const display = dpByVisit[v.id] || [];
        const checkinAddr = (v.meta && v.meta.checkin_address)
            || (v.checkin_lat != null && v.checkin_lng != null ? `${v.checkin_lat}, ${v.checkin_lng}` : '');
        return {
            'STT': i + 1,
            'Nhân viên': v.saleman_name || '',
            'Ngày': v.checkin_at ? moment(v.checkin_at).format('DD/MM/YYYY') : '',
            'Thứ': weekdayVn(v.checkin_at),
            'Mã KH': v.customer_code || '',
            'Tên KH': v.customer_name || '',
            'Nhóm KH': grpByCust[v.customer] || '',
            'SĐT': v.customer_contact_number || '',
            'Địa chỉ': v.customer_address_raw || '',
            'Check in': v.checkin_at ? moment(v.checkin_at).format('HH:mm') : '',
            'Check out': v.checkout_at ? moment(v.checkout_at).format('HH:mm') : '',
            'Số giờ': hoursMinutes(v.duration_minutes),
            'Địa chỉ checkin': checkinAddr,
            'Ảnh 1': photoUrl(base, v.checkin_photo),
            'Ảnh 2': photoUrl(base, photoIdOf(display[0])),
            'Ảnh 3': photoUrl(base, photoIdOf(display[1])),
            'Ảnh 4': photoUrl(base, photoIdOf(display[2])),
        };
    });
}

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

module.exports = {
    aggregateAttendance, aggregateVisits, summarizeSales,
    weekdayVn, hoursMinutes, photoIdOf, photoUrl,
    VISIT_DETAIL_COLUMNS, buildVisitDetailRows,
};
