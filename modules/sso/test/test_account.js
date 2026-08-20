const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { createAccountService } = require('../lib/account');
const { fakeApp } = require('./helpers');

const USER = {
    id: 7,
    sso_sub: '11111111-2222-3333-4444-555555555555',
    username: 'nvkd01',
    name: 'Nguyễn Văn A',
    email: 'a@lilog.vn',
    password: '$argon2id$v=19$m=...$hashcuamatkhau',
    active: true,
    admin: false,
    is_external: false,
    account_type: 'system',
    party_id: 42,
    login_failure_count: 0,
    updated_at: '2026-08-01T10:00:00.000Z',
};

function svc(extra = {}) {
    const app = fakeApp(Object.assign({
        users: [USER],
        roles: { 7: [{ role_id_name: 'Nhân viên kinh doanh' }, { role_id_name: 'Kho' }] },
    }, extra));
    return { app, accounts: createAccountService(app) };
}

describe('SSO findAccount', () => {
    it('should tìm được tài khoản theo sso_sub', async () => {
        const { accounts } = svc();
        const acc = await accounts.findAccount({}, USER.sso_sub);
        assert.ok(acc);
        assert.equal(acc.accountId, USER.sso_sub);
    });

    it('should trả undefined với sub không tồn tại', async () => {
        const { accounts } = svc();
        assert.equal(await accounts.findAccount({}, 'khong-co-that'), undefined);
    });

    it('should trả undefined khi tài khoản đã bị khoá (active=false)', async () => {
        const { accounts } = svc({ users: [{ ...USER, active: false }] });
        assert.equal(await accounts.findAccount({}, USER.sso_sub), undefined);
    });
});

describe('SSO claims theo scope', () => {
    it('should chỉ trả sub khi chỉ có scope openid', async () => {
        const { accounts } = svc();
        const acc = await accounts.findAccount({}, USER.sso_sub);
        assert.deepEqual(await acc.claims('id_token', 'openid'), { sub: USER.sso_sub });
    });

    it('should trả tên và tên đăng nhập với scope profile', async () => {
        const { accounts } = svc();
        const acc = await accounts.findAccount({}, USER.sso_sub);
        const c = await acc.claims('id_token', 'openid profile');
        assert.equal(c.name, 'Nguyễn Văn A');
        assert.equal(c.preferred_username, 'nvkd01');
        assert.equal(typeof c.updated_at, 'number', 'updated_at của OIDC là epoch seconds');
    });

    it('should luôn báo email_verified=false vì lilog chưa có luồng xác minh email', async () => {
        const { accounts } = svc();
        const acc = await accounts.findAccount({}, USER.sso_sub);
        const c = await acc.claims('id_token', 'openid email');
        assert.equal(c.email, 'a@lilog.vn');
        assert.equal(c.email_verified, false,
            'trả true khi chưa verify là mở đường cho RP gộp tài khoản theo email — lỗ hổng chiếm tài khoản');
    });

    it('should trả vai trò với scope lilog', async () => {
        const { accounts } = svc();
        const acc = await accounts.findAccount({}, USER.sso_sub);
        const c = await acc.claims('id_token', 'openid lilog');
        assert.deepEqual(c.roles, ['Nhân viên kinh doanh', 'Kho']);
        assert.equal(c.account_type, 'system');
        assert.equal(c.is_external, false);
    });

    it('should NOT rò mật khẩu, party_id hay số lần đăng nhập sai ở bất kỳ scope nào', async () => {
        const { accounts } = svc();
        const acc = await accounts.findAccount({}, USER.sso_sub);
        const c = await acc.claims('id_token', 'openid profile email lilog offline_access');
        for (const leak of ['password', 'party_id', 'login_failure_count', 'admin', 'id']) {
            assert.equal(c[leak], undefined, `claim "${leak}" không được rời khỏi hệ thống`);
        }
    });

    it('should NOT trả claim của scope không được cấp', async () => {
        const { accounts } = svc();
        const acc = await accounts.findAccount({}, USER.sso_sub);
        const c = await acc.claims('id_token', 'openid profile');
        assert.equal(c.email, undefined);
        assert.equal(c.roles, undefined);
    });
});

describe('SSO checkClientAccess', () => {
    const base = { client_id: 'app-1', active: true, first_party: true };

    it('should cho qua khi client không đặt điều kiện nào', async () => {
        const { accounts } = svc();
        assert.equal((await accounts.checkClientAccess(USER, base)).ok, true);
    });

    it('should reject khi account_type không nằm trong danh sách của client', async () => {
        const { accounts } = svc();
        const r = await accounts.checkClientAccess(USER, { ...base, allowed_account_types: ['member'] });
        assert.equal(r.ok, false);
        assert.match(r.reason, /account_type/);
    });

    it('should cho qua khi account_type nằm trong danh sách', async () => {
        const { accounts } = svc();
        assert.equal((await accounts.checkClientAccess(USER, { ...base, allowed_account_types: ['system'] })).ok, true);
    });

    it('should reject khi user thiếu quyền bắt buộc của client', async () => {
        const { accounts } = svc({ permissionKey: { kpi_view: 3 }, granted: { 7: [] } });
        const r = await accounts.checkClientAccess(USER, { ...base, required_permission: 'kpi_view' });
        assert.equal(r.ok, false);
        assert.match(r.reason, /thiếu quyền/);
    });

    it('should cho qua khi user có quyền bắt buộc', async () => {
        const { accounts } = svc({ permissionKey: { kpi_view: 3 }, granted: { 7: [3] } });
        assert.equal((await accounts.checkClientAccess(USER, { ...base, required_permission: 'kpi_view' })).ok, true);
    });

    it('should reject khi client trỏ tới permission KHÔNG tồn tại — cấu hình sai phải đóng cổng', async () => {
        const { app, accounts } = svc({ permissionKey: {} });
        const r = await accounts.checkClientAccess(USER, { ...base, required_permission: 'go_sai_ten' });
        assert.equal(r.ok, false);
        assert.ok(app.logger.entries.some((e) => e.level === 'error'), 'phải ghi log lỗi cấu hình');
    });

    it('should cho admin đi qua cổng permission, nhất quán với req.allowTo()', async () => {
        const { accounts } = svc({ permissionKey: { kpi_view: 3 }, granted: {} });
        const admin = { ...USER, admin: true };
        assert.equal((await accounts.checkClientAccess(admin, { ...base, required_permission: 'kpi_view' })).ok, true);
    });

    it('should reject khi client đã tắt', async () => {
        const { accounts } = svc();
        const r = await accounts.checkClientAccess(USER, { ...base, active: false });
        assert.equal(r.ok, false);
    });

    it('should cho tài khoản sso vào app khai allowed_account_types = [sso]', async () => {
        const ssoUser = { ...USER, id: 9, account_type: 'sso', sso_sub: 'sub-sso' };
        const { accounts } = svc({ users: [ssoUser] });
        assert.equal((await accounts.checkClientAccess(ssoUser, { ...base, allowed_account_types: ['sso'] })).ok, true);
    });

    it('should NOT cho tài khoản sso vào app chỉ dành cho system', async () => {
        const ssoUser = { ...USER, id: 9, account_type: 'sso', sso_sub: 'sub-sso' };
        const { accounts } = svc({ users: [ssoUser] });
        const r = await accounts.checkClientAccess(ssoUser, { ...base, allowed_account_types: ['system'] });
        assert.equal(r.ok, false);
    });

    it('should chấp nhận sso khi client không khai allowed_account_types (mặc định mọi loại)', async () => {
        const ssoUser = { ...USER, id: 9, account_type: 'sso', sso_sub: 'sub-sso' };
        const { accounts } = svc({ users: [ssoUser] });
        assert.equal((await accounts.checkClientAccess(ssoUser, base)).ok, true);
    });

    it('should NOT cho tài khoản member vào app chỉ dành cho system', async () => {
        const member = { ...USER, id: 8, account_type: 'member', sso_sub: 'sub-member' };
        const { accounts } = svc({ users: [member] });
        const r = await accounts.checkClientAccess(member, { ...base, allowed_account_types: ['system'] });
        assert.equal(r.ok, false);
    });
});
