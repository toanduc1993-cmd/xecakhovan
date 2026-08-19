/**
 * Cầu nối giữa oidc-provider và bảng `account` của lilog.
 *
 * Hai việc:
 *  1. findAccount() — oidc-provider gọi mỗi lần cần claims để phát IdToken/userinfo.
 *  2. checkClientAccess() — quyết định user CÓ được đăng nhập vào một RP cụ thể hay không.
 *     Việc này KHÔNG phải của oidc-provider: thư viện chỉ lo giao thức, còn "ai vào được
 *     app nào" là quy tắc nghiệp vụ của lilog.
 */
const { ACCOUNT_TYPES } = require('../models/sso.client');

// Danh sách TRẮNG các claim được phép rời khỏi hệ thống. Cố tình liệt kê thay vì loại trừ:
// thêm cột mới vào `account` (số CCCD, lương, ...) không được tự động chảy ra RP.
const CLAIMS_BY_SCOPE = {
    profile: ['name', 'preferred_username', 'updated_at'],
    email: ['email', 'email_verified'],
    lilog: ['account_type', 'is_external', 'roles'],
};

const SCOPES = ['openid', 'profile', 'email', 'lilog', 'offline_access'];

function createAccountService(app) {
    const logger = app.logger;

    /** Đọc user theo `sub` đối ngoại. Trả undefined nếu không có hoặc đã bị khoá. */
    async function loadBySub(sub) {
        const User = app.db.getModel('user');
        // active=false là tài khoản đã nghỉ việc hoặc bị khoá do sai mật khẩu nhiều lần
        // (User.login_failed). Đã khoá ở web thì phải khoá luôn ở mọi app SSO.
        return User.first([['sso_sub', '=', sub], ['active', '=', true]]);
    }

    async function roleNames(userId) {
        const User = app.db.getModel('user');
        const rows = await User.get_roles(userId);
        return rows.map((r) => r.role_id_name).filter(Boolean);
    }

    /**
     * findAccount theo interface của oidc-provider.
     * `sub` ở đây là account.sso_sub (UUID), KHÔNG phải account.id.
     */
    async function findAccount(ctx, sub) {
        const user = await loadBySub(sub);
        if (!user) { return undefined; }

        return {
            accountId: sub,
            async claims(use, scope) {
                const granted = new Set(String(scope || '').split(' ').filter(Boolean));
                const out = { sub };

                if (granted.has('profile')) {
                    out.name = user.name || null;
                    out.preferred_username = user.username;
                    // updated_at của OIDC là epoch seconds, không phải ISO string.
                    out.updated_at = user.updated_at ? Math.floor(new Date(user.updated_at).getTime() / 1000) : undefined;
                }
                if (granted.has('email')) {
                    out.email = user.email || null;
                    // lilog CHƯA có luồng xác minh email. Khai false để RP không tin nhầm và
                    // dùng email làm khoá gộp tài khoản — đó là lỗ hổng chiếm tài khoản kinh điển.
                    // Chỉ đổi thành true khi thực sự có bước verify email trong hệ thống.
                    out.email_verified = false;
                }
                if (granted.has('lilog')) {
                    out.account_type = user.account_type;
                    out.is_external = user.is_external === true;
                    out.roles = await roleNames(user.id);
                }
                return out;
            },
            // Giữ bản ghi thô cho checkClientAccess trong cùng một request, khỏi query lại.
            _user: user,
        };
    }

    /**
     * User có quyền đăng nhập vào client này không?
     * Trả { ok: true } hoặc { ok: false, reason } — reason để LOG, không trả nguyên văn ra
     * trình duyệt (nói rõ "bạn thiếu quyền X" là tiết lộ cấu trúc phân quyền nội bộ).
     */
    async function checkClientAccess(user, client) {
        if (!user || !client) { return { ok: false, reason: 'thiếu user hoặc client' }; }

        if (client.active === false) {
            return { ok: false, reason: `client ${client.client_id} đang tắt` };
        }

        const allowed = Array.isArray(client.allowed_account_types) && client.allowed_account_types.length
            ? client.allowed_account_types
            : ACCOUNT_TYPES;   // không khai báo = chấp nhận mọi loại
        if (!allowed.includes(user.account_type)) {
            return { ok: false, reason: `account_type "${user.account_type}" không nằm trong ${JSON.stringify(allowed)} của client ${client.client_id}` };
        }

        if (!client.required_permission) { return { ok: true } }

        // Nhất quán với req.allowTo() ở core/auth.js: admin đi qua mọi cổng phân quyền.
        if (user.admin === true) { return { ok: true } }

        const actionId = app.auth.permissionKey[client.required_permission];
        if (actionId === undefined) {
            // Client trỏ tới permission không tồn tại (gõ sai, hoặc module cấp quyền đã bị gỡ).
            // TỪ CHỐI chứ không bỏ qua: cấu hình sai phải làm cổng đóng lại, không phải mở ra.
            logger.error({ client_id: client.client_id, permission: client.required_permission },
                'SSO: client trỏ tới permission không tồn tại — từ chối đăng nhập');
            return { ok: false, reason: `permission "${client.required_permission}" không tồn tại trong hệ thống` };
        }

        const permissions = await app.auth.get_permission_dict(user.id);
        if (!permissions.get(actionId)) {
            return { ok: false, reason: `user thiếu quyền "${client.required_permission}" cho client ${client.client_id}` };
        }
        return { ok: true };
    }

    return { findAccount, checkClientAccess, loadBySub, roleNames };
}

module.exports = { createAccountService, CLAIMS_BY_SCOPE, SCOPES };
