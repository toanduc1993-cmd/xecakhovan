/**
 * member_api_scope — bề mặt API của App BTNET Member (`account_type = 'member'`).
 *
 * Đây là POLICY thuộc về btnet; CƠ CHẾ thực thi nằm ở `modules/api/api_scope.js`. Đăng ký trong
 * `btnet/index.js → root.loaded()`. Module `api` không biết gì về app di động — thêm platform mới
 * chỉ cần đăng ký scope của nó, không sửa module api.
 *
 * Đây là BẢN SAO bề mặt API của app (btnet-member-app/lib/services/member_api.dart). Thêm tính
 * năng gọi model-method mới cho app → phải thêm dòng ở đây, có chủ đích. Nếu quên, app nhận 403
 * `API_SCOPE_DENIED`.
 *
 * CỐ Ý KHÔNG dùng pattern `'bt.member.*': true` (dù api_scope có hỗ trợ). Lý do:
 *   1. Mất kiểm soát mức METHOD — pattern true mở luôn `write`/`remove`/`search` của 14 model,
 *      rơi về chỉ còn dựa vào phân quyền role, đúng thứ lớp này sinh ra để bù.
 *   2. Model `bt.member.*` thêm sau này (báo cáo nội bộ, công cụ vận hành…) sẽ TỰ ĐỘNG lộ ra app
 *      mà không ai phải cân nhắc. Deny-by-default buộc mỗi lần mở là một quyết định.
 * Hai model quản trị vẫn khai `false` tường minh: vừa là tài liệu, vừa chặn cứng nếu về sau có
 * ai thêm pattern rộng vào scope này.
 *
 * Giá trị `true` = mọi method công khai của model (dùng khi model chỉ phục vụ app và không có
 * method nào ngoài phạm vi app). `api_scope` vẫn chặn `init`/`sync`/method bắt đầu bằng `_`.
 */
const MEMBER_API_SCOPE = {
    // === CẤM tuyệt đối — model quản trị, không thuộc bề mặt app ===
    'bt.member.admin': false,
    'bt.member.account': false,

    // === Bề mặt app ===
    'bt.member': ['profile', 'regions', 'set_region', 'credit_summary', 'change_password', 'update_profile'],
    'bt.member.address': ['list', 'create', 'update', 'remove_address', 'provinces', 'wards'],
    // Model chỉ đọc res.setting để trả thông tin cập nhật app; permissions() = { version: true }
    // (mọi tài khoản đã đăng nhập) và không có method nào ngoài phạm vi app → mở cả model.
    'bt.member.app': true,
    'bt.member.banner': ['active_banners'],
    'bt.member.cart': ['preview', 'reorder'],
    'bt.member.catalog': ['products', 'product_detail', 'product_images', 'categories'],
    'bt.member.finance': ['summary'],
    'bt.member.loyalty': ['wallet', 'history', 'tier'],
    'bt.member.notification': ['inbox', 'mark_read', 'register_device'],
    'bt.member.order': ['orders', 'read_order', 'create_order', 'cancel_order'],
    'bt.member.post': ['published', 'detail'],
    'bt.member.promotion': ['list'],
    'bt.member.report': ['top_products', 'finance', 'loyalty'],
    'bt.member.support': ['faq', 'contacts'],
};

/** Giá trị `account.account_type` của tài khoản App Member (xem system/models/user.js). */
const MEMBER_ACCOUNT_TYPE = 'member';

module.exports = { MEMBER_API_SCOPE, MEMBER_ACCOUNT_TYPE };
