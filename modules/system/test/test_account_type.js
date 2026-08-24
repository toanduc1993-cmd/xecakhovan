const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
    ACCOUNT_TYPE, ACCOUNT_TYPES,
    canUseAdminWeb, adminWebDeniedMessage, normalizeAccountType,
} = require('../models/user');

describe('account_type — danh mục loại tài khoản', () => {
    it('should có đủ ba loại: system, member, sso', () => {
        assert.deepEqual(ACCOUNT_TYPES, ['system', 'member', 'sso']);
        assert.equal(ACCOUNT_TYPE.SSO, 'sso');
    });
});

describe('account_type — cổng vào web quản trị', () => {
    it('should cho tài khoản system vào', () => {
        assert.equal(canUseAdminWeb(ACCOUNT_TYPE.SYSTEM), true);
    });

    it('should chặn tài khoản member', () => {
        assert.equal(canUseAdminWeb(ACCOUNT_TYPE.MEMBER), false);
    });

    it('should chặn tài khoản sso', () => {
        assert.equal(canUseAdminWeb(ACCOUNT_TYPE.SSO), false);
    });

    it('should chặn loại tài khoản lạ — danh sách trắng, không phải danh sách đen', () => {
        // Điểm mấu chốt: thêm loại mới sau này phải mặc định BỊ CHẶN.
        for (const value of ['loai-moi', 'SYSTEM', 'System', 'sso ']) {
            assert.equal(canUseAdminWeb(value), false, `giá trị ${JSON.stringify(value)} không được lọt`);
        }
    });

    it('should coi giá trị trống là tài khoản chưa phân loại và CHO qua', () => {
        // Cột là NOT NULL DEFAULT 'system' nên trong DB không bao giờ trống. Chặn ở đây là
        // khoá nhầm nhân sự nội bộ khi một đường code nạp user với tập cột rút gọn.
        // Quyết định có sẵn từ đợt phân loại member — xem
        // modules/btnet/test/test_member_account_type.js.
        for (const value of [undefined, null, '']) {
            assert.equal(canUseAdminWeb(value), true, `giá trị ${JSON.stringify(value)} phải được qua`);
        }
    });

    it('should báo đúng lý do theo từng loại, không để người dùng tưởng sai mật khẩu', () => {
        assert.match(adminWebDeniedMessage(ACCOUNT_TYPE.MEMBER), /BTNET Member/);
        assert.match(adminWebDeniedMessage(ACCOUNT_TYPE.SSO), /ứng dụng liên kết/);
        assert.ok(adminWebDeniedMessage('gi-do').length > 0, 'loại lạ vẫn phải có thông báo');
    });
});

describe('account_type — chuẩn hoá lúc tạo tài khoản', () => {
    it('should mặc định system khi không khai báo', () => {
        for (const value of [undefined, null, '']) {
            assert.equal(normalizeAccountType(value), ACCOUNT_TYPE.SYSTEM);
        }
    });

    it('should giữ nguyên loại hợp lệ', () => {
        assert.equal(normalizeAccountType('member'), 'member');
        assert.equal(normalizeAccountType('sso'), 'sso');
        assert.equal(normalizeAccountType('system'), 'system');
    });

    it('should reject loại không hợp lệ thay vì âm thầm đổi về system', () => {
        // Gõ nhầm mà lặng lẽ thành 'system' là vô tình cấp quyền vào web quản trị.
        assert.throws(() => normalizeAccountType('ssoo'), /không hợp lệ/);
        assert.throws(() => normalizeAccountType('admin'), /không hợp lệ/);
        assert.throws(() => normalizeAccountType('SSO'), /không hợp lệ/, 'phân biệt hoa thường');
    });
});
