/**
 * Import/Export điểm bán trong tuyến qua Excel — logic mapping thuần (Contract: T-BE-5.3).
 * Phần đọc/ghi file .xlsx (aspose.cells.node) nằm ở controller; ở đây chỉ map hàng ↔ record.
 */
const { isValidFreq, normalizeWeekdays } = require('./freq');

const COLUMNS = [
    { key: 'customer_code', label: 'Mã điểm bán' },
    { key: 'customer_name', label: 'Tên điểm bán' },
    { key: 'freq', label: 'Tần suất (F1/F2/F4/F8)' },
    { key: 'weekdays', label: 'Thứ trong tuần (vd 2,4)' },
    { key: 'sequence', label: 'Thứ tự' },
];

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

module.exports = { COLUMNS, routeLineToRow, parseWeekdaysCell, rowToRouteLine };
