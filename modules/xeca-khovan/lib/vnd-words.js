/**
 * Đọc số tiền bằng chữ tiếng Việt (YCBS-01 §7.2, §6.4): 14.180.000 -> "Mười bốn triệu một trăm tám mươi nghìn đồng".
 * Làm tròn tới đồng. Dùng cho phiếu xuất kho PX và bảng kê tháng.
 */
const DIGITS = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];
const UNITS = ['', ' nghìn', ' triệu', ' tỷ'];

/** Đọc một nhóm 3 chữ số. full = nhóm không đứng đầu (phải đọc "không trăm", "lẻ"). */
function readGroup(n, full){
    const h = Math.floor(n / 100);
    const t = Math.floor((n % 100) / 10);
    const u = n % 10;
    const out = [];
    if (h > 0 || full) out.push(`${DIGITS[h]} trăm`);
    if (t > 1){
        out.push(`${DIGITS[t]} mươi`);
        if (u === 1) out.push('mốt');
        else if (u === 4) out.push('tư');
        else if (u === 5) out.push('lăm');
        else if (u > 0) out.push(DIGITS[u]);
    } else if (t === 1){
        out.push('mười');
        if (u === 5) out.push('lăm');
        else if (u > 0) out.push(DIGITS[u]);
    } else if (u > 0){
        if (h > 0 || full) out.push('lẻ');
        out.push(DIGITS[u]);
    }
    return out.join(' ');
}

function readNumber(n){
    if (n === 0) return 'không';
    const groups = [];
    let x = n;
    while (x > 0){
        groups.push(x % 1000);
        x = Math.floor(x / 1000);
    }
    const parts = [];
    for (let i = groups.length - 1; i >= 0; i--){
        const g = groups[i];
        if (g === 0) continue;
        // Nhóm tỷ lặp lại cho số rất lớn: i >= 3 -> "tỷ" theo bội.
        const unit = i % 3 === 0 && i > 0 ? UNITS[3] + (i > 3 ? UNITS[3].repeat((i / 3) - 1) : '') : UNITS[i % 3];
        parts.push(readGroup(g, i < groups.length - 1) + unit);
    }
    return parts.join(' ').replace(/\s+/g, ' ').trim();
}

/** @returns {string} "Mười bốn triệu ... đồng" (viết hoa chữ đầu). */
function vndWords(amount){
    const n = Math.round(Math.abs(Number(amount) || 0));
    const text = `${Number(amount) < 0 ? 'âm ' : ''}${readNumber(n)} đồng`;
    return text.charAt(0).toUpperCase() + text.slice(1);
}

module.exports = {vndWords, readNumber};
