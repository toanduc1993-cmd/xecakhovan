/**
 * account.account_type — phân loại chủ thể đăng nhập trên MỘT bảng credential duy nhất.
 *
 * Bối cảnh: `account` là identity chung của toàn hệ (JWT sub = account.id, phân quyền qua
 * account_role, ~20 bảng FK về account). Thành viên App BTNET dùng chung bảng này qua
 * bt_member_account (map account ↔ wh_customer). Tách credential sang bảng riêng sẽ nhân đôi
 * code path xác thực + làm `sub` mất tính duy nhất → thay vì tách, phân loại bằng cột này.
 *
 * Giá trị: 'system' (nhân sự nội bộ / tích hợp) | 'member' (tài khoản App BTNET Member).
 * Dùng để: chặn member đăng nhập web quản trị, lọc danh sách Users, và là điểm rẽ nhánh
 * DUY NHẤT nếu sau này cần password policy / khoá tài khoản khác nhau theo loại.
 *
 * DEFAULT 'system': mọi tài khoản hiện có giữ nguyên hành vi — migration này KHÔNG đổi dữ liệu.
 * Phân loại các account thành viên đang tồn tại làm ở NGUỒN (không backfill trong migration):
 *   - Tài khoản tạo mới: bt.member.admin.write() set account_type='member' ngay lúc tạo.
 *   - Tài khoản cũ: chạy script code hoá `modules/btnet/scripts/classify-member-accounts.js`
 *     (dry-run mặc định, cần --apply).
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    // ifNotExists: một số môi trường tạo schema bằng model sync() thay vì migration,
    // cột có thể đã tồn tại → giữ migration chạy được ở mọi nơi.
    pgm.addColumns('account', {
        account_type: { type: 'varchar(20)', notNull: true, default: 'system' },
    }, { ifNotExists: true });
    // Lọc danh sách Users (account_type = 'system') chạy mỗi lần mở màn quản trị → cần index.
    pgm.createIndex('account', 'account_type', { ifNotExists: true });
};

exports.down = (pgm) => {
    pgm.dropIndex('account', 'account_type', { ifExists: true });
    pgm.dropColumns('account', ['account_type'], { ifExists: true });
};
