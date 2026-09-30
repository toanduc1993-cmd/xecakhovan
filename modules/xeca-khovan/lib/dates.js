/**
 * Cột DATE được pg parse thành Date lúc 00:00 giờ hệ thống (Asia/Ho_Chi_Minh); JSON hoá ra UTC
 * ("2026-09-28" -> "2026-09-27T17:00:00.000Z") làm web/app hiển thị lùi 1 ngày.
 * Chuẩn hoá các cột DATE của module về chuỗi 'YYYY-MM-DD' theo giờ địa phương trước khi trả ra.
 */
function toYmd(v){
    if (!(v instanceof Date) || Number.isNaN(v.getTime())) return v;
    const p = n => String(n).padStart(2, '0');
    return `${v.getFullYear()}-${p(v.getMonth() + 1)}-${p(v.getDate())}`;
}

function normalizeDates(row, fields){
    if (!row) return row;
    for (const f of fields){
        if (row[f] !== undefined) row[f] = toYmd(row[f]);
    }
    return row;
}

module.exports = {toYmd, normalizeDates};
