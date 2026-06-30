/**
 * lib/roles.js — Chức vụ (role) KPI: GĐKD / GSBH / NVKD.
 * role lưu TƯỜNG MINH ở kpi.saleman.role (1 dòng/người). Ai chưa set → suy mặc định
 * (KPI channel_revenue → GDKD, còn lại → NVKD). KHÔNG suy được GSBH (dùng chung loại KPI
 * với NVKD) → GSBH phải set tay.
 */
const ROLES = ['GDKD', 'GSBH', 'NVKD'];
const ORDER = { GDKD: 0, GSBH: 1, NVKD: 2 }; // thứ tự hiển thị: GĐKD → GSBH → NVKD
const LABEL = { GDKD: 'GĐKD', GSBH: 'GSBH', NVKD: 'NVBH' };
const POSITION = { GDKD: 'Giám đốc kinh doanh', GSBH: 'Giám sát bán hàng', NVKD: 'Nhân viên bán hàng' };

/** Suy role mặc định từ tập assignment (kèm a.definition) của 1 người khi chưa set tường minh. */
function derive(assignments) {
    return (assignments || []).some((a) => a.definition && a.definition.object === 'channel_revenue') ? 'GDKD' : 'NVKD';
}

/** Role tường minh đã set → { salemanId: role }. */
async function explicit_map(db, salemanIds) {
    const ids = [...new Set((salemanIds || []).filter((v) => v != null))];
    if (!ids.length) {
        return {};
    }
    const rows = await db.getModel('kpi.saleman.role').search([['saleman', 'IN', ids]], { fields: ['saleman', 'role'] });
    const m = {};
    for (const r of rows) {
        m[r.saleman] = r.role;
    }
    return m;
}

/**
 * Resolve role cho từng saleman từ assignments đã collect (kèm a.definition).
 * Trả { salemanId: role } — ưu tiên tường minh, fallback suy mặc định.
 */
async function resolve(db, assignments) {
    const bySaleman = {};
    for (const a of (assignments || [])) {
        (bySaleman[a.saleman] = bySaleman[a.saleman] || []).push(a);
    }
    const ids = Object.keys(bySaleman).map(Number);
    const explicit = await explicit_map(db, ids);
    const out = {};
    for (const id of ids) {
        out[id] = explicit[id] || derive(bySaleman[id]);
    }
    return out;
}

module.exports = { ROLES, ORDER, LABEL, POSITION, derive, explicit_map, resolve };
