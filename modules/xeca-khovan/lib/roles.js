/**
 * Role mặc định của module XECA Kho vận — tạo tự động trong install() (mỗi lần khởi động).
 * Idempotent: chưa có -> tạo; đã có -> chỉ BỔ SUNG quyền còn thiếu, không xoá quyền người vận hành
 * tự thêm. Không dùng ON CONFLICT: DB cũ có thể thiếu UNIQUE trên role.name.
 */
const auth = require('../auth');

const DEFAULT_ROLES = [
    {name: 'XECA - Tài xế XECA', grants: [auth.VIEW.id, auth.DRIVER.id, auth.DRIVER_XECA.id]},
    // Tài xế của đối tác trung chuyển (Sao Nghệ, Văn Minh…) — ADR XK-0006. Đổi tên từ role cũ, giữ người đang gán.
    {name: 'XECA - Tài xế đối tác', renamedFrom: ['XECA - Tài xế Sao Nghệ'], grants: [auth.VIEW.id, auth.DRIVER.id, auth.DRIVER_3PL.id]},
    {name: 'XECA - Lilog BTCOM', grants: [auth.INTEGRATION.id, auth.VIEW.id]},
];

// Role cũ (trước khi tách 2 loại tài xế): chỉ có kv_driver -> không còn thao tác được bước nào.
// KHÔNG tự xoá/đổi (có thể đang gán cho người dùng) — install() cảnh báo để vận hành chuyển sang role mới.
const LEGACY_ROLES = ['XECA - Tài xế'];

function mergeGrants(current, add){
    const list = String(current || '').split(',').map(s => s.trim()).filter(Boolean);
    for (const g of add){
        if (!list.includes(g)) list.push(g);
    }
    return list.join(',');
}

/** @returns [{name, status: 'create'|'rename'|'update'|'exists'}] */
async function ensureRoles(pool, roles = DEFAULT_ROLES){
    const result = [];
    for (const r of roles){
        let cur = (await pool.query('SELECT id, granted FROM role WHERE name = $1 ORDER BY id LIMIT 1', [r.name])).rows[0];
        if (!cur && r.renamedFrom){
            // Đổi tên role cũ thay vì tạo role mới: tài khoản đang gán giữ nguyên quyền.
            const old = (await pool.query('SELECT id, granted FROM role WHERE name = ANY($1) ORDER BY id LIMIT 1', [r.renamedFrom])).rows[0];
            if (old){
                await pool.query('UPDATE role SET name = $2, updated_at = NOW() WHERE id = $1', [old.id, r.name]);
                result.push({name: r.name, status: 'rename'});
                cur = old;
            }
        }
        if (!cur){
            await pool.query('INSERT INTO role (name, granted, created_at, updated_at) VALUES ($1, $2, NOW(), NOW())',
                [r.name, r.grants.join(',')]);
            result.push({name: r.name, status: 'create'});
            continue;
        }
        const merged = mergeGrants(cur.granted, r.grants);
        if (merged !== (cur.granted || '')){
            await pool.query('UPDATE role SET granted = $2, updated_at = NOW() WHERE id = $1', [cur.id, merged]);
            result.push({name: r.name, status: 'update'});
        } else {
            result.push({name: r.name, status: 'exists'});
        }
    }
    return result;
}

/** Role cũ còn đang được gán cho người dùng: [{name, users}] */
async function legacyRolesInUse(pool){
    const rs = await pool.query(
        `SELECT r.name, count(ar.user_id)::int AS users FROM role r JOIN account_role ar ON ar.role_id = r.id
         WHERE r.name = ANY($1) GROUP BY r.name`, [LEGACY_ROLES]);
    return rs.rows;
}

module.exports = {DEFAULT_ROLES, LEGACY_ROLES, ensureRoles, mergeGrants, legacyRolesInUse};
