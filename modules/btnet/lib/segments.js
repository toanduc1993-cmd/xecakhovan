/**
 * Phân khúc KH cho App Đi tuyến — gom NHÓM THỰC (sale_customer_group, ~115 nhóm lộn xộn)
 * vào 4 RỔ cố định N1–N4 + "Khác". App chỉ hiện 5 chip; "Khác" = KH KHÔNG thuộc nhóm nào của
 * N1–N4. Config admin lưu ở res.setting 'bt.saleman.segments' (JSON):
 *   { "N1": ["KA","KA_HCM"], "N2": ["MT"], "N3": ["GT", 123], "N4": ["BTNETSIBUON"] }
 * Giá trị mỗi rổ là MÃ (code) hoặc ID nhóm thực. Logic thuần (test được).
 */
const BUCKET_KEYS = ['N1', 'N2', 'N3', 'N4'];
const OTHER_KEY = 'KHAC';
const OTHER_LABEL = 'Khác';

/** Parse config thô (string JSON hoặc object) → { N1:[ref], N2:[ref], N3:[ref], N4:[ref] }. */
function parseSegments(raw) {
    let obj = raw;
    if (typeof raw === 'string') { try { obj = JSON.parse(raw); } catch (e) { obj = {}; } }
    if (!obj || typeof obj !== 'object') obj = {};
    const out = {};
    for (const k of BUCKET_KEYS) {
        const arr = Array.isArray(obj[k]) ? obj[k] : [];
        out[k] = [...new Set(arr.map((v) => String(v).trim()).filter(Boolean))];
    }
    return out;
}

/** Tách refs → { ids:[number], codes:[string] } (ref toàn số = id, còn lại = mã). */
function splitRefs(refs) {
    const ids = [];
    const codes = [];
    for (const r of refs || []) {
        const s = String(r).trim();
        if (!s) continue;
        if (/^\d+$/.test(s)) ids.push(parseInt(s, 10)); else codes.push(s);
    }
    return { ids: [...new Set(ids)], codes: [...new Set(codes)] };
}

/** Gộp toàn bộ ref của N1–N4 (cho rổ "Khác" = phần bù). */
function allBucketRefs(cfg) {
    return [...new Set(BUCKET_KEYS.reduce((acc, k) => acc.concat(cfg[k] || []), []))];
}

/** Danh mục chip trả về App: N1–N4 + Khác (nhãn cố định N1..N4 / "Khác"). */
function bucketCatalog() {
    return [
        ...BUCKET_KEYS.map((k) => ({ id: k, code: k, name: k })),
        { id: OTHER_KEY, code: OTHER_KEY, name: OTHER_LABEL },
    ];
}

module.exports = { BUCKET_KEYS, OTHER_KEY, OTHER_LABEL, parseSegments, splitRefs, allBucketRefs, bucketCatalog };
