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

/**
 * Parse config ĐẦY ĐỦ (string JSON hoặc object) → { N1:{groups:[ref], default:ref|null}, ... }.
 * Đọc được CẢ 2 dạng (tương thích ngược):
 *   - mảng cũ:  { "N2": ["BTNETSIBUON"] }                              → default = null
 *   - dạng mới: { "N2": { "groups": ["A","B"], "default": "A" } }      → có nhóm mặc định khi tạo KH
 */
function parseSegmentsFull(raw) {
    let obj = raw;
    if (typeof raw === 'string') { try { obj = JSON.parse(raw); } catch (e) { obj = {}; } }
    if (!obj || typeof obj !== 'object') obj = {};
    const out = {};
    for (const k of BUCKET_KEYS) {
        const v = obj[k];
        let arr = [];
        let def = null;
        if (Array.isArray(v)) {
            arr = v;
        } else if (v && typeof v === 'object') {
            arr = Array.isArray(v.groups) ? v.groups : [];
            def = v.default != null && String(v.default).trim() ? String(v.default).trim() : null;
        }
        out[k] = {
            groups: [...new Set(arr.map((x) => String(x).trim()).filter(Boolean))],
            default: def,
        };
    }
    return out;
}

/** Parse config thô → { N1:[ref], ... } (API cũ — consumer chip lọc/rà soát dùng, đọc được cả dạng mới). */
function parseSegments(raw) {
    const full = parseSegmentsFull(raw);
    const out = {};
    for (const k of BUCKET_KEYS) out[k] = full[k].groups;
    return out;
}

/**
 * Nhóm MẶC ĐỊNH của 1 rổ khi TẠO/GÁN KH:
 *   1 nhóm → chính nó (khớp cấu hình 1-1 hiện tại, không cần admin thao tác);
 *   nhiều nhóm → nhóm được đánh dấu default (phải nằm trong groups);
 *   0 nhóm / nhiều nhóm chưa đánh dấu → NÉM LỖI — TUYỆT ĐỐI không gán bừa nhóm đầu tiên.
 */
function defaultGroupRefForBucket(cfgFull, bucket) {
    const b = (cfgFull && cfgFull[bucket]) || { groups: [], default: null };
    if (b.groups.length === 1) return b.groups[0];
    if (b.groups.length > 1 && b.default && b.groups.includes(b.default)) return b.default;
    throw new Error(`Phân khúc ${bucket} chưa gán nhóm khách hàng mặc định — liên hệ quản trị viên`);
}

/**
 * Suy RỔ hiện tại của KH từ danh sách nhóm thực (mã hoặc id) — cho màn Sửa (App + web).
 * Không thuộc rổ nào → null (KHÔNG trả 'KHAC': ngữ cảnh gán hiểu là "chưa phân khúc").
 * @param {object} cfg dạng mảng từ parseSegments
 * @param {Array<string|number>} customerRefs mã/id nhóm của KH
 */
function segmentOfCustomer(cfg, customerRefs) {
    const mine = new Set((customerRefs || []).map((r) => String(r).trim()).filter(Boolean));
    if (!mine.size) return null;
    for (const k of BUCKET_KEYS) {
        for (const ref of (cfg && cfg[k]) || []) {
            if (mine.has(String(ref))) return k;
        }
    }
    return null;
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

/* ===================== DB-aware (dùng chung cho App + web + luồng duyệt) ===================== */

/** Đọc config phân khúc từ res.setting 'bt.saleman.segments' (dạng đầy đủ). */
async function readSegmentsFull(db) {
    const Setting = db.getModel('res.setting');
    return parseSegmentsFull(await Setting.readStr('bt.saleman.segments'));
}

/** Tra 1 ref (mã hoặc id) → bản ghi sale.customer.group. Không thấy → lỗi nêu rõ ref. */
async function _groupByRef(db, ref) {
    const Group = db.getModel('sale.customer.group');
    const s = String(ref).trim();
    const g = /^\d+$/.test(s)
        ? await Group.first([['id', '=', parseInt(s, 10)]])
        : await Group.first([['code', '=', s]]);
    if (!g) throw new Error(`Không tìm thấy nhóm khách hàng "${s}" — kiểm tra cấu hình phân khúc`);
    return g;
}

/**
 * Phân giải rổ N1–N4 → NHÓM THỰC mặc định (bản ghi sale.customer.group).
 * Sale chỉ chọn N1–N4; BE tự hiểu (vd N2 = BTNETSIBUON theo cấu hình).
 */
async function resolveSegmentGroup(db, bucket) {
    if (!BUCKET_KEYS.includes(bucket)) {
        throw new Error(`Phân khúc "${bucket}" không hợp lệ (chỉ nhận ${BUCKET_KEYS.join('/')})`);
    }
    const full = await readSegmentsFull(db);
    const ref = defaultGroupRefForBucket(full, bucket);
    return _groupByRef(db, ref);
}

/** Resolve danh sách ref (mã/id) → mảng group id thật. */
async function _refsToGroupIds(db, refs) {
    const { ids, codes } = splitRefs(refs);
    if (!ids.length && !codes.length) return [];
    const Group = db.getModel('sale.customer.group');
    let dom;
    if (ids.length && codes.length) dom = ['|', ['id', 'IN', ids], ['code', 'IN', codes]];
    else if (ids.length) dom = [['id', 'IN', ids]];
    else dom = [['code', 'IN', codes]];
    const rows = await Group.search(dom, { fields: ['id'], limit: 100000 });
    return rows.map((r) => r.id);
}

/**
 * Gán KH vào rổ mới — CHỈ HOÁN ĐỔI nhóm PHÂN KHÚC, KHÔNG GHI ĐÈ danh sách nhóm:
 *   (1) gỡ CHỈ những nhóm hiện tại thuộc rổ N1–N4 (trừ chính nhóm đích);
 *   (2) thêm nhóm mặc định của rổ mới (nếu chưa có);
 *   (3) GIỮ NGUYÊN mọi nhóm ngoài N1–N4 (vùng, chiến dịch, "Khác"…).
 * TUYỆT ĐỐI không ghi groups=[nhóm_mới] — sẽ xoá sạch nhóm vùng/chiến dịch của KH.
 */
async function applySegmentGroup(db, customerId, bucket) {
    const target = await resolveSegmentGroup(db, bucket);
    const cfg = parseSegments(await db.getModel('res.setting').readStr('bt.saleman.segments'));
    const bucketGroupIds = new Set(await _refsToGroupIds(db, allBucketRefs(cfg)));
    const Member = db.getModel('sale.customer.group.member');
    const current = await Member.search([['customer', '=', customerId]], { limit: 100000 });
    const removed = [];
    let hasTarget = false;
    for (const m of current) {
        if (m.customer_group === target.id) { hasTarget = true; continue; }
        if (bucketGroupIds.has(m.customer_group)) {
            await Member.remove([['customer', '=', customerId], ['customer_group', '=', m.customer_group]]);
            removed.push(m.customer_group);
        }
    }
    if (!hasTarget) await Member.write({ customer: customerId, customer_group: target.id });
    return { group: target, removed, added: !hasTarget };
}

module.exports = {
    BUCKET_KEYS, OTHER_KEY, OTHER_LABEL,
    parseSegments, parseSegmentsFull, splitRefs, allBucketRefs, bucketCatalog,
    defaultGroupRefForBucket, segmentOfCustomer,
    readSegmentsFull, resolveSegmentGroup, applySegmentGroup,
};
