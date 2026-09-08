/**
 * lib/admin_user.js — "Admin" cho các chức năng nhạy cảm của module Đi tuyến (08/09: import chuyển loại VNPOST):
 * cờ core user.admin === true (super admin) HOẶC thuộc nhóm quyền tên "Administrator" (role seed của hệ thống,
 * so tên không phân biệt hoa/thường). Người chỉ có quyền quản lý module (auth.MANAGE) KHÔNG phải admin.
 */
async function isAdminUser(db, user) {
    if (!user) return false;
    if (user.admin === true) return true;
    const roleIds = Array.isArray(user.roles) ? user.roles.map((r) => (r && typeof r === 'object' ? r.role_id || r.id : r)) : [];
    if (!roleIds.length) return false;
    try {
        const roles = await db.getModel('role').search([['id', 'IN', roleIds]], { fields: ['id', 'name'] });
        return roles.some((r) => String(r.name || '').trim().toLowerCase() === 'administrator');
    } catch (e) {
        return false; // không tra được nhóm quyền → coi như không phải admin (fail-closed)
    }
}

module.exports = { isAdminUser };
