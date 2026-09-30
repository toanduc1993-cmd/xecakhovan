/**
 * Loại tài xế (XECA / Sao Nghệ) theo quyền của tài khoản gắn với party tài xế.
 * Dùng khi vận hành GÁN việc (b3, b5, b16) để không gán nhầm loại, và để lọc danh sách chọn tài xế.
 * Tài xế = có bản ghi tp_driver + tài khoản đang hoạt động có quyền loại tương ứng (admin: mọi loại).
 */
const auth = require('../auth');

const DRIVER_TYPE = {
    xeca: {perm: auth.DRIVER_XECA.id, label: 'Tài xế XECA'},
    '3pl': {perm: auth.DRIVER_3PL.id, label: 'Tài xế Sao Nghệ'},
};

// So quyền trong role.granted (CSV) — chuẩn hoá bỏ khoảng trắng, bọc dấu phẩy để khớp nguyên từ.
const HAS_PERM_SQL = `(a.admin OR EXISTS (
    SELECT 1 FROM account_role ar JOIN role r ON r.id = ar.role_id
    WHERE ar.user_id = a.id AND (',' || replace(COALESCE(r.granted, ''), ' ', '') || ',') LIKE ('%,' || $2 || ',%')))`;

/** Party [party] có phải tài xế loại [type] không. */
async function driverHasType(db, party, type){
    const t = DRIVER_TYPE[type];
    if (!party || !t) return false;
    const rs = await db.query(
        `SELECT 1 FROM tp_driver d JOIN account a ON a.party_id = d.id AND a.active
         WHERE d.id = $1 AND ${HAS_PERM_SQL} LIMIT 1`, [party, t.perm]);
    return rs.rowCount > 0;
}

/** Danh sách tài xế (id = party, name) — lọc theo loại nếu có [type]. */
async function listDrivers(db, type){
    const t = type ? DRIVER_TYPE[type] : null;
    if (type && !t) return [];
    const rs = t
        ? await db.query(
            `SELECT DISTINCT d.id, p.name FROM tp_driver d JOIN res_party p ON p.id = d.id
             JOIN account a ON a.party_id = d.id AND a.active
             WHERE $1::int IS NULL AND ${HAS_PERM_SQL} ORDER BY p.name LIMIT 500`, [null, t.perm])
        : await db.query('SELECT d.id, p.name FROM tp_driver d JOIN res_party p ON p.id = d.id ORDER BY p.name LIMIT 500');
    return rs.rows;
}

module.exports = {DRIVER_TYPE, driverHasType, listDrivers};
