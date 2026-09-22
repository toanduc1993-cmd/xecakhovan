/**
 * Tổng hợp báo cáo đi tuyến — logic thuần (E-BE-9). Nhận record thô → dòng báo cáo.
 * Thay thế các báo cáo DMS ngoài: timesheets, visitsheets, summaryOrderSales.
 */
const moment = require('moment');
const { diffMinutes } = require('./time');

// moment().day(): 0=Chủ nhật .. 6=Thứ bảy
const WEEKDAY_VN = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

// Giờ HIỂN THỊ luôn theo GMT+7 (Asia/Ho_Chi_Minh) — cố định bằng utcOffset, KHÔNG
// phụ thuộc TZ container (Docker mặc định UTC sẽ làm lệch -7h). Khớp lib/timesheet.js.
const TZ_OFFSET_MIN = 420; // GMT+7 không có DST → offset cố định, an toàn không cần tzdata.

/** moment của timestamp, ép về giờ địa phương GMT+7 để format/lấy giờ-phút-thứ. */
function local(ts) {
    return moment(ts).utcOffset(TZ_OFFSET_MIN);
}

/** Thứ trong tuần kiểu VN từ ngày (rỗng nếu không có/không hợp lệ). Tính theo GMT+7. */
function weekdayVn(date) {
    if (!date) return '';
    const d = local(date);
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
// "Chủ hàng" = wh_storer của NHÂN VIÊN đi tuyến (wh_storer_user theo party) — hệ thống KHÔNG
// gắn chủ hàng lên lượt viếng thăm/điểm bán; 1 sale thuộc nhiều chủ hàng → liệt kê ", ".
// 14 cột gốc (cột 14 = Ghi chú sale ghi tại điểm bán — rt_visit_step bước note, lib/visit_notes);
// số cột ảnh KHÔNG cố định — sinh động theo số ảnh thực tế (xem visitDetailColumns).
const VISIT_DETAIL_BASE_COLUMNS = [
    'STT', 'Nhân viên', 'Chủ hàng', 'Ngày', 'Thứ',
    'Mã KH', 'Tên KH', 'Nhóm KH', 'SĐT', 'Địa chỉ',
    'Check in', 'Check out', 'Số giờ', 'Kết cục', 'Địa chỉ checkin', 'Ghi chú',
];
// Giữ tên cũ cho tương thích import — nay = đúng 13 cột gốc (ảnh tách riêng, không giới hạn 4).
const VISIT_DETAIL_COLUMNS = VISIT_DETAIL_BASE_COLUMNS;

/**
 * Cột cho XUẤT EXCEL: 13 cột gốc + "Ảnh 1".."Ảnh N" với N = số ảnh nhiều nhất trong kỳ.
 * Tránh cắt cụt ảnh (trước đây cứng 4 cột → rớt ảnh thứ 5 trở đi).
 */
function visitDetailColumns(rows) {
    let maxPhotos = 0;
    for (const r of rows || []) {
        const n = (r && Array.isArray(r.photos) && r.photos.length) || 0;
        if (n > maxPhotos) maxPhotos = n;
    }
    const photoCols = [];
    for (let i = 1; i <= maxPhotos; i += 1) photoCols.push(`Ảnh ${i}`);
    return [...VISIT_DETAIL_BASE_COLUMNS, ...photoCols];
}

/**
 * Báo cáo chi tiết viếng thăm — 1 dòng / 1 lượt. Logic thuần.
 * @param {object[]} visits rt.visit đã join saleman.name + customer.code/name/contact_number/address_raw
 * @param {object} ctx
 *   - displayPhotosByVisit {visitId: [fileId..]} ảnh trưng bày theo visit
 *   - ownersBySaleman {salemanId: 'Chủ hàng A, Chủ hàng B'} chủ hàng của NVKD (wh.storer.user)
 *   - groupsByCustomer {customerId: 'Nhóm A, Nhóm B'} nhóm KH (sale.customer.group)
 *   - notesByVisit {visitId: 'ghi chú'} ghi chú sale ghi tại điểm bán (lib/visit_notes)
 *   - photoBase string base URL ghép link ảnh
 * @returns {object[]} mỗi dòng: 13 cột gốc + mảng `photos` (đầy đủ, không giới hạn) +
 *   các khoá "Ảnh 1".."Ảnh N" splay từ photos để xuất Excel.
 */
function buildVisitDetailRows(visits, ctx = {}) {
    const dpByVisit = ctx.displayPhotosByVisit || {};
    const grpByCust = ctx.groupsByCustomer || {};
    const ownerBySale = ctx.ownersBySaleman || {};
    const notesBy = ctx.notesByVisit || {};
    const base = ctx.photoBase || '';
    return (visits || []).map((v, i) => {
        const display = dpByVisit[v.id] || [];
        const checkinAddr = (v.meta && v.meta.checkin_address)
            || (v.checkin_lat != null && v.checkin_lng != null ? `${v.checkin_lat}, ${v.checkin_lng}` : '');
        // Ảnh check-in trước, rồi TOÀN BỘ ảnh trưng bày — không giới hạn 4 (trước đây rớt ảnh thứ 5+).
        const photos = [v.checkin_photo, ...display.map(photoIdOf)]
            .map((f) => photoUrl(base, f))
            .filter(Boolean);
        const row = {
            'STT': i + 1,
            'Nhân viên': v.saleman_name || '',
            'Chủ hàng': ownerBySale[v.saleman] || '',
            'Ngày': v.checkin_at ? local(v.checkin_at).format('DD/MM/YYYY') : '',
            'Thứ': weekdayVn(v.checkin_at),
            'Mã KH': v.customer_code || '',
            'Tên KH': v.customer_name || '',
            'Nhóm KH': grpByCust[v.customer] || '',
            'SĐT': v.customer_contact_number || '',
            'Địa chỉ': v.customer_address_raw || '',
            'Check in': v.checkin_at ? local(v.checkin_at).format('HH:mm') : '',
            'Check out': v.checkout_at ? local(v.checkout_at).format('HH:mm') : '',
            'Số giờ': hoursMinutes(v.duration_minutes),
            // 64A.3C — lượt đóng cửa vẫn là visit hợp lệ (tính độ phủ), chỉ dán nhãn phân biệt.
            // 64F — auto_closed: hệ thống tự đóng lượt bỏ quên; vẫn tính đã thăm (đã có ảnh
            // check-in từ open) nhưng phân biệt được với check-out chủ động trên báo cáo.
            'Kết cục': v.outcome === 'store_closed' ? 'Điểm bán đóng cửa'
                : v.outcome === 'auto_closed' ? 'Hệ thống tự đóng (quên check-out)' : '',
            'Địa chỉ checkin': checkinAddr,
            'Ghi chú': notesBy[v.id] || '',
            photos,
        };
        // Splay ra cột "Ảnh N" (động theo số ảnh thực) phục vụ xuất Excel.
        photos.forEach((url, idx) => { row[`Ảnh ${idx + 1}`] = url; });
        return row;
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
    weekdayVn, hoursMinutes, photoIdOf, photoUrl, local,
    VISIT_DETAIL_COLUMNS, VISIT_DETAIL_BASE_COLUMNS, visitDetailColumns, buildVisitDetailRows,
};
