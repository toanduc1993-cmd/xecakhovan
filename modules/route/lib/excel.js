/**
 * Import/Export điểm bán trong tuyến qua Excel — logic mapping thuần (Contract: T-BE-5.3).
 * Tạo file .xlsx có border + dòng hướng dẫn ở cuối: xem lib/line_template.js.
 * Cột "Mã tuyến" cho phép thêm điểm bán vào NHIỀU tuyến trong 1 lần upload.
 */
const { isValidFreq, normalizeWeekdays } = require('./freq');

const COLUMNS = [
    { key: 'route_code', label: 'Mã tuyến (để trống = tuyến đang chọn)', width: 26 },
    { key: 'customer_code', label: 'Mã điểm bán (bắt buộc)', width: 22 },
    { key: 'customer_name', label: 'Tên điểm bán (tham khảo)', width: 28 },
    { key: 'freq', label: 'Tần suất/tháng (F1=1, F2=2, F4=4, F8=8)', width: 20 },
    { key: 'weekdays', label: 'Thứ ghé (2=T2…8=CN, cách nhau dấu phẩy)', width: 24 },
    { key: 'sequence', label: 'Thứ tự ghé (số)', width: 14 },
];

// Chú thích từng trường — IN Ở CUỐI bảng (dưới dữ liệu) để người dùng đọc & làm theo.
const NOTES = [
    'HƯỚNG DẪN ĐIỀN (xoá phần này trước khi không cần):',
    '• Mã tuyến: mã tuyến cần thêm điểm bán. Có thể điền NHIỀU tuyến khác nhau trong cùng 1 file. Để trống = dùng tuyến đang chọn lúc upload.',
    '• Mã điểm bán: BẮT BUỘC — mã điểm bán ĐÃ CÓ trong hệ thống (vd: KH012312).',
    '• Tên điểm bán: không bắt buộc, chỉ để dễ đọc/đối chiếu.',
    '• Tần suất: số lần ghé trong tháng — F1=1, F2=2, F4=4, F8=8 lần. Để trống nếu không đặt.',
    '• Thứ ghé: 2=T2, 3=T3 … 7=T7, 8=CN; nhiều thứ cách nhau dấu phẩy (vd: 2,4). Để trống = mọi ngày.',
    '• Thứ tự ghé: số nguyên — thứ tự ghé điểm trong tuyến.',
];

/** Record dòng tuyến (đã join customer + mã tuyến) → 1 hàng excel (keyed theo COLUMNS.key). */
function routeLineToRow(line, customer = {}, routeCode = '') {
    const wd = Array.isArray(line.weekdays) ? line.weekdays : [];
    return {
        route_code: routeCode || '',
        customer_code: customer.code || '',
        customer_name: customer.name || '',
        freq: line.freq || '',
        weekdays: wd.join(','),
        sequence: line.sequence != null ? line.sequence : '',
    };
}

/** Parse ô weekdays "2,4" → [2,4] (chuẩn hoá qua normalizeWeekdays; nhận 2..8, 8=CN). */
function parseWeekdaysCell(cell) {
    if (cell === null || cell === undefined || cell === '') return [];
    const parts = String(cell).split(/[,;\s]+/).filter(Boolean).map((s) => parseInt(s, 10));
    return normalizeWeekdays(parts);
}

/**
 * 1 hàng excel + id customer + id route đã resolve → payload rt.route.line. Ném lỗi nếu freq sai.
 * @param {object} row { freq, weekdays, sequence }
 * @param {number} customerId id wh.customer (resolve từ customer_code ở controller)
 * @param {number} routeId    id rt.route (resolve từ route_code, hoặc tuyến đang chọn)
 */
function rowToRouteLine(row, customerId, routeId) {
    if (row.freq && !isValidFreq(row.freq)) {
        throw new Error(`Tần suất "${row.freq}" không hợp lệ (F1/F2/F4/F8)`);
    }
    const seq = parseInt(row.sequence, 10);
    return {
        route: routeId,
        customer: customerId,
        freq: row.freq || null,
        weekdays: parseWeekdaysCell(row.weekdays),
        sequence: Number.isInteger(seq) ? seq : null,
        active: true,
    };
}

module.exports = { COLUMNS, NOTES, routeLineToRow, parseWeekdaysCell, rowToRouteLine };
