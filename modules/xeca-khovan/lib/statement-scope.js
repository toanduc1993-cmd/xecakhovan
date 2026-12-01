/**
 * Phạm vi xem bảng kê tháng (YCBS-03 §3.3 mục 3, SPEC-ycbs03-goi-B §2.2).
 *  - kv_billing (Đối soát): thấy tất cả.
 *  - kv_statement_partner: bảng kê XECA – đối tác của các đối tác sở hữu kho trung chuyển người đó được gán (kv_hub_user → kv_hub.partner).
 *  - kv_statement_btcom: bảng kê XECA – BTCOM của chủ hàng người đó được gán (wh_storer_user).
 *  - Có quyền nhưng chưa gán kho / chủ hàng: không thấy gì. Quản trị không có các quyền trên: không xem bảng kê.
 * Bảng kê bên rỗng (chưa xác định đối tác / chủ hàng) chỉ Đối soát thấy.
 */
const auth = require('../auth');
const {RELATIONS} = require('./billing');

const NONE = [['kv_statement.id', '=', '00000000-0000-0000-0000-000000000000']];

/**
 * @param {(perm: string) => boolean} can
 * @param {{owners?: Array<number|string>, partners?: string[]}} assigned chủ hàng / tên đối tác được gán
 * @returns {{all: true} | {btcom: string[], partner: string[]}}
 */
function buildScope(can, assigned = {}){
    if (can(auth.BILLING.id)) return {all: true};
    const clean = a => [...new Set((a || []).map(x => (x == null ? '' : String(x).trim())).filter(Boolean))];
    return {
        btcom: can(auth.STATEMENT_BTCOM.id) ? clean(assigned.owners) : [],
        partner: can(auth.STATEMENT_PARTNER.id) ? clean(assigned.partners) : [],
    };
}

/** Phạm vi -> domain tiền tố của ORM Lilog ('|', '&' đứng trước toán hạng). */
function scopeDomains(scope){
    if (scope.all) return [];
    const groups = [];
    if (scope.btcom.length) groups.push(['&', ['kv_statement.relation', '=', RELATIONS.BTCOM], ['kv_statement.party', 'IN', scope.btcom]]);
    if (scope.partner.length) groups.push(['&', ['kv_statement.relation', '=', RELATIONS.PARTNER], ['kv_statement.party', 'IN', scope.partner]]);
    if (!groups.length) return NONE;
    if (groups.length === 1) return groups[0];
    return ['|', ...groups[0], ...groups[1]];
}

/** Bảng kê [st] có nằm trong phạm vi không (không cần cơ sở dữ liệu). */
function inScope(scope, st){
    if (scope.all) return true;
    const party = st.party == null ? '' : String(st.party);
    if (st.relation === RELATIONS.BTCOM) return scope.btcom.includes(party);
    if (st.relation === RELATIONS.PARTNER) return scope.partner.includes(party);
    return false;
}

/** Nạp phạm vi của người dùng từ cơ sở dữ liệu. */
async function loadScope(pool, user, can){
    if (can(auth.BILLING.id)) return {all: true};
    const party = user && user.party_id;
    if (!party) return buildScope(can, {});
    const owners = can(auth.STATEMENT_BTCOM.id)
        ? (await pool.query('SELECT storer FROM wh_storer_user WHERE party = $1', [party])).rows.map(r => r.storer)
        : [];
    const partners = can(auth.STATEMENT_PARTNER.id)
        ? (await pool.query(
            `SELECT DISTINCT h.partner FROM kv_hub_user hu JOIN kv_hub h ON h.id = hu.hub
             WHERE hu.party = $1 AND COALESCE(h.partner, '') <> ''`, [party])).rows.map(r => r.partner)
        : [];
    return buildScope(can, {owners, partners});
}

module.exports = {buildScope, scopeDomains, inScope, loadScope, NONE};
