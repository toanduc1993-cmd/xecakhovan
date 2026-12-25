/**
 * Ai được chọn làm tài xế khi vận hành GÁN việc (b3, b5, b16) — suy từ quyền bước của tài khoản (ADR XK-0009, SPEC §8b.3):
 *  - xeca (hn_driver, b5)      : có quyền b7 nhận hàng tại kho tổng;
 *  - 3pl  (sn_driver, b3)      : có quyền b9 nhận hàng tại bến;
 *  - trip (tài xế chuyến, b16) : có quyền b17 xuất kho trung chuyển.
 * Tài xế = có bản ghi tp_driver + tài khoản đang hoạt động có quyền tương ứng (admin: mọi loại).
 */
const auth = require('../auth');

const DRIVER_TYPE = {
    xeca: {perm: auth.KV_B07_PICK_UP.id, label: 'Tài xế XECA'},
    '3pl': {perm: auth.KV_B09_RECEIVE_HANDOVER.id, label: 'Tài xế đối tác'},
    trip: {perm: auth.KV_B17_SHIP.id, label: 'Tài xế chuyến giao bưu điện'},
};

// So quyền trong role.granted (CSV) — chuẩn hoá bỏ khoảng trắng, bọc dấu phẩy để khớp nguyên từ.
const HAS_PERM_SQL = `(a.admin OR EXISTS (
    SELECT 1 FROM account_role ar JOIN role r ON r.id = ar.role_id
    WHERE ar.user_id = a.id AND (',' || replace(COALESCE(r.granted, ''), ' ', '') || ',') LIKE ('%,' || $2 || ',%')))`;

// Loại tài xế cách ly theo kho trung chuyển (SPEC §2c). Tài xế XECA (b5) không thuộc đối tác nào.
const HUB_TYPES = ['3pl', 'trip'];
// Tài xế thuộc hub $3. Hub chưa gán tài xế nào (chưa cấu hình) thì giữ cách cũ: mọi tài xế chưa thuộc hub khác.
const IN_HUB_SQL = `(EXISTS (SELECT 1 FROM kv_hub_user hu WHERE hu.party = d.id AND hu.hub = $3)
    OR (NOT EXISTS (SELECT 1 FROM kv_hub_user hu JOIN tp_driver td ON td.id = hu.party WHERE hu.hub = $3)
        AND NOT EXISTS (SELECT 1 FROM kv_hub_user hu WHERE hu.party = d.id)))`;

// Tài xế XECA (b5) không phải người của đối tác: không thuộc kho trung chuyển nào (SPEC §2c) — kể cả khi có quyền b7.
const NOT_PARTNER_SQL = 'NOT EXISTS (SELECT 1 FROM kv_hub_user hu WHERE hu.party = d.id)';

/** Chạy câu có điều kiện hub; bảng kv_hub_user chưa sync (42P01) thì chạy lại không lọc hub. */
async function withHubFallback(db, sqlHub, sqlNoHub, params){
    try {
        return await db.query(sqlHub, params);
    } catch (e){
        if (e.code !== '42P01') throw e;
        return db.query(sqlNoHub, params.slice(0, 2));
    }
}

/** Party [party] có phải tài xế loại [type] không — [hub]: với tài xế đối tác/chuyến, phải thuộc hub đó (SPEC §2c). */
async function driverHasType(db, party, type, hub){
    const t = DRIVER_TYPE[type];
    if (!party || !t) return false;
    const base = `SELECT 1 FROM tp_driver d JOIN account a ON a.party_id = d.id AND a.active WHERE d.id = $1 AND ${HAS_PERM_SQL}`;
    let rs;
    if (hub && HUB_TYPES.includes(type)){
        rs = await withHubFallback(db, `${base} AND ${IN_HUB_SQL} LIMIT 1`, `${base} LIMIT 1`, [party, t.perm, hub]);
    } else if (type === 'xeca'){
        rs = await withHubFallback(db, `${base} AND ${NOT_PARTNER_SQL} LIMIT 1`, `${base} LIMIT 1`, [party, t.perm]);
    } else {
        rs = await db.query(`${base} LIMIT 1`, [party, t.perm]);
    }
    return rs.rowCount > 0;
}

/** Danh sách tài xế (id = party, name) — lọc theo loại nếu có [type], theo kho trung chuyển nếu có [hub]. */
async function listDrivers(db, type, hub){
    const t = type ? DRIVER_TYPE[type] : null;
    if (type && !t) return [];
    if (!t){
        return (await db.query('SELECT d.id, p.name FROM tp_driver d JOIN res_party p ON p.id = d.id ORDER BY p.name LIMIT 500')).rows;
    }
    // ycbs03.4: kèm số trong hồ sơ (mobile) — hộp Xác nhận hiện "Người nhận tại bến: <tên> · <số>", thiếu thì khai số.
    const base = `SELECT DISTINCT d.id, p.name, p.mobile FROM tp_driver d JOIN res_party p ON p.id = d.id
             JOIN account a ON a.party_id = d.id AND a.active
             WHERE $1::int IS NULL AND ${HAS_PERM_SQL}`;
    const tail = 'ORDER BY p.name LIMIT 500';
    let rs;
    if (hub && HUB_TYPES.includes(type)){
        rs = await withHubFallback(db, `${base} AND ${IN_HUB_SQL} ${tail}`, `${base} ${tail}`, [null, t.perm, hub]);
    } else if (type === 'xeca'){
        rs = await withHubFallback(db, `${base} AND ${NOT_PARTNER_SQL} ${tail}`, `${base} ${tail}`, [null, t.perm]);
    } else {
        rs = await db.query(`${base} ${tail}`, [null, t.perm]);
    }
    return rs.rows;
}

module.exports = {DRIVER_TYPE, HUB_TYPES, driverHasType, listDrivers};
