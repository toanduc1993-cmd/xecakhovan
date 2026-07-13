/**
 * lib/route_import.js — Import TUYẾN từ Excel: map header → record chuẩn hoá (THUẦN, không DB).
 *
 * Bám khuôn lib/import_points.js (header-mapped) + lib/excel.js (COLUMNS/NOTES cho mẫu tải về).
 * Phần resolve NV phụ trách + ghi DB nằm ở rt.route.import_routes (DB-aware).
 * Trùng mã tuyến → BỎ QUA (không ghi đè) — quyết định user, giống import điểm bán.
 */
const moment = require('moment');
const { normalizeVisitWeekdays } = require('./route_bridge');

/** Header Excel → key nội bộ. Label cột mẫu (ROUTE_COLUMNS) phải khớp key của map này. */
const ROUTE_HEADER_MAP = {
    'Mã tuyến': 'code',
    'Tên tuyến': 'name',
    'Vùng/Nhóm': 'region',
    'Địa bàn': 'area',
    'Nhân viên phụ trách': 'saleman',
    'Ngày đi tuyến': 'visit_weekdays',
    'Ngày bắt đầu': 'start_date',
    'Không giới hạn': 'unlimited',
    'Trạng thái': 'active',
};

/** Header bắt buộc tối thiểu để coi file là mẫu import tuyến hợp lệ. */
const ROUTE_REQUIRED_HEADERS = ['Mã tuyến', 'Tên tuyến'];

/** Cột của file mẫu tải về (khớp form tạo tuyến) — label = header của ROUTE_HEADER_MAP. */
const ROUTE_COLUMNS = [
    { key: 'code', label: 'Mã tuyến', width: 18 },
    { key: 'name', label: 'Tên tuyến', width: 30 },
    { key: 'region', label: 'Vùng/Nhóm', width: 18 },
    { key: 'area', label: 'Địa bàn', width: 20 },
    { key: 'saleman', label: 'Nhân viên phụ trách', width: 22 },
    { key: 'visit_weekdays', label: 'Ngày đi tuyến', width: 18 },
    { key: 'start_date', label: 'Ngày bắt đầu', width: 16 },
    { key: 'unlimited', label: 'Không giới hạn', width: 14 },
    { key: 'active', label: 'Trạng thái', width: 14 },
];

// Chú thích từng trường — IN Ở CUỐI bảng mẫu (như mẫu Điểm bán trong tuyến).
const ROUTE_NOTES = [
    'HƯỚNG DẪN ĐIỀN (xoá phần này trước khi nhập):',
    '• Mã tuyến: BẮT BUỘC — trùng mã với tuyến đã có sẽ BỎ QUA dòng đó (không ghi đè).',
    '• Tên tuyến: BẮT BUỘC.',
    '• Vùng/Nhóm, Địa bàn: không bắt buộc.',
    '• Nhân viên phụ trách: username (tên đăng nhập) hoặc tên đầy đủ của NV. Không tìm thấy → tuyến vẫn được tạo nhưng KHÔNG gán NV.',
    '• Ngày đi tuyến: 2=T2, 3=T3 … 7=T7, 8=CN; nhiều thứ cách nhau dấu phẩy (vd: 2,4,6). Để trống hoặc 0 = không giới hạn ngày.',
    '• Ngày bắt đầu: YYYY-MM-DD hoặc DD/MM/YYYY (vd: 2026-07-01 hoặc 01/07/2026).',
    '• Không giới hạn: đánh x hoặc 1 = tuyến đi mọi ngày (bỏ qua cột Ngày đi tuyến).',
    '• Trạng thái: để trống = Hoạt động; điền "Khóa"/"Ngừng"/0 = không dùng.',
];

function clean(v) {
    if (v == null) return '';
    return String(v).trim();
}

/** Ô kiểu cờ (Không giới hạn): x/1/có/true/yes → true, còn lại false. */
function parseBoolCell(v) {
    const s = clean(v).toLowerCase();
    return ['1', 'x', 'true', 'yes', 'y', 'có', 'co'].includes(s);
}

/** Ô Trạng thái: mặc định Hoạt động; Khóa/Ngừng/0/false/inactive → false. */
function parseActiveCell(v) {
    const s = clean(v).toLowerCase();
    if (!s) return true;
    return !['0', 'false', 'khóa', 'khoá', 'khoa', 'ngừng', 'ngưng', 'ngung', 'inactive', 'không', 'khong', 'no'].includes(s);
}

/** Ô Ngày bắt đầu → { value: 'YYYY-MM-DD'|null, error? }. Nhận Date object (aspose) hoặc chuỗi. */
function parseStartDateCell(v) {
    if (v == null || v === '') return { value: null };
    if (v instanceof Date) return { value: moment(v).format('YYYY-MM-DD') };
    const s = clean(v);
    if (!s) return { value: null };
    const m = moment(s, ['YYYY-MM-DD', 'DD/MM/YYYY', 'D/M/YYYY'], true);
    if (!m.isValid()) return { value: null, error: `Ngày bắt đầu "${s}" không hợp lệ (YYYY-MM-DD hoặc DD/MM/YYYY)` };
    return { value: m.format('YYYY-MM-DD') };
}

/** Ô Ngày đi tuyến "2,4,6" → [2,4,6]; rỗng/0 → [] (không giới hạn ngày). */
function parseWeekdaysCell(v) {
    const s = clean(v);
    if (!s) return [];
    const parts = s.split(/[,;\s]+/).filter(Boolean).map((x) => parseInt(x, 10));
    return normalizeVisitWeekdays(parts);
}

/**
 * Map 1 dòng (object keyed theo header Excel) → record tuyến chuẩn hoá.
 * Trả null nếu dòng rỗng (thiếu Mã tuyến) hoặc là dòng HƯỚNG DẪN ở cuối mẫu.
 * Lỗi định dạng từng ô (vd ngày sai) → gom vào rec.errors (model báo theo dòng, không chặn cả file).
 */
function mapRouteRecord(rowObj) {
    const r = {};
    for (const [header, key] of Object.entries(ROUTE_HEADER_MAP)) {
        r[key] = rowObj[header];
    }
    const code = clean(r.code);
    if (!code) return null;
    if (/^HƯỚNG DẪN/i.test(code) || code.startsWith('•')) return null; // dòng hướng dẫn cuối mẫu
    const errors = [];
    const date = parseStartDateCell(r.start_date);
    if (date.error) errors.push(date.error);
    const rec = {
        code,
        name: clean(r.name),
        region: clean(r.region) || null,
        area: clean(r.area) || null,
        saleman: clean(r.saleman),
        visit_weekdays: parseWeekdaysCell(r.visit_weekdays),
        start_date: date.value,
        unlimited: parseBoolCell(r.unlimited),
        active: parseActiveCell(r.active),
    };
    if (errors.length) rec.errors = errors;
    return rec;
}

module.exports = {
    ROUTE_HEADER_MAP, ROUTE_REQUIRED_HEADERS, ROUTE_COLUMNS, ROUTE_NOTES,
    clean, parseBoolCell, parseActiveCell, parseStartDateCell, parseWeekdaysCell, mapRouteRecord,
};
