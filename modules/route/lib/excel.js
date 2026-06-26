/**
 * Import/Export điểm bán trong tuyến qua Excel — logic mapping thuần (Contract: T-BE-5.3).
 * Phần đọc/ghi file .xlsx (aspose.cells.node) nằm ở controller; ở đây chỉ map hàng ↔ record.
 */
const { isValidFreq, normalizeWeekdays } = require('./freq');

const COLUMNS = [
    { key: 'customer_code', label: 'Mã điểm bán (bắt buộc)' },
    { key: 'customer_name', label: 'Tên điểm bán (tham khảo, không bắt buộc)' },
    { key: 'freq', label: 'Tần suất/tháng (F1=1, F2=2, F4=4, F8=8 lần)' },
    { key: 'weekdays', label: 'Thứ ghé (2=T2…7=T7, 8=CN; cách nhau dấu phẩy, vd 2,4; để trống = mọi ngày)' },
    { key: 'sequence', label: 'Thứ tự ghé (số)' },
];

// Dòng HƯỚNG DẪN chèn ngay dưới header khi export — mỗi ô là chú thích + ví dụ cho cột đó,
// để người dùng đọc hiểu cần điền gì. Import sẽ BỎ QUA dòng này (customer_code bắt đầu bằng "VD:").
const HINT_ROW = {
    customer_code: 'VD: KH012312 — bắt buộc, là mã điểm bán đã có trong hệ thống',
    customer_name: 'VD: Tạp hoá Minh Hiền — không bắt buộc, chỉ để dễ đọc',
    freq: 'VD: F4 — số lần ghé/tháng: F1=1, F2=2, F4=4, F8=8 (để trống nếu không đặt)',
    weekdays: 'VD: 2,4 — thứ ghé: 2=T2, 3=T3 … 7=T7, 8=CN; nhiều thứ cách nhau dấu phẩy; để trống = mọi ngày',
    sequence: 'VD: 1 — thứ tự ghé trong tuyến (số nguyên)',
};

/** Dòng có phải dòng hướng dẫn/ví dụ không (để import bỏ qua, không coi là dữ liệu). */
function isHintRow(code) {
    const s = String(code == null ? '' : code).trim().toLowerCase();
    return s.startsWith('vd:') || s.startsWith('ví dụ');
}

/** Map mảng hàng (keyed theo COLUMNS.key) → hàng keyed theo NHÃN (để print_table_to_res ghi đúng cột). */
function toLabelRows(rows) {
    return (rows || []).map((r) => {
        const out = {};
        for (const c of COLUMNS) out[c.label] = (r[c.key] == null ? '' : r[c.key]);
        return out;
    });
}

/** Record dòng tuyến (đã join customer) → 1 hàng excel. */
function routeLineToRow(line, customer = {}) {
    const wd = Array.isArray(line.weekdays) ? line.weekdays : [];
    return {
        customer_code: customer.code || '',
        customer_name: customer.name || '',
        freq: line.freq || '',
        weekdays: wd.join(','),
        sequence: line.sequence != null ? line.sequence : '',
    };
}

/** Parse ô weekdays "2,4" → [2,4] (chuẩn hoá qua normalizeWeekdays). */
function parseWeekdaysCell(cell) {
    if (cell === null || cell === undefined || cell === '') return [];
    const parts = String(cell).split(/[,;\s]+/).filter(Boolean).map((s) => parseInt(s, 10));
    return normalizeWeekdays(parts);
}

/**
 * 1 hàng excel + id customer đã resolve → payload rt.route.line. Ném lỗi nếu freq sai.
 * @param {object} row { freq, weekdays, sequence }
 * @param {number} customerId id wh.customer (resolve từ customer_code ở controller)
 * @param {number} routeId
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

module.exports = { COLUMNS, HINT_ROW, isHintRow, toLabelRows, routeLineToRow, parseWeekdaysCell, rowToRouteLine };
