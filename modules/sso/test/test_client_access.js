const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { validate, validateAll } = require('../lib/redirect_uri');
const clients = require('../lib/clients');
const secretbox = require('../lib/secretbox');
const { fakeApp, TEST_SECRET } = require('./helpers');

describe('SSO redirect_uri', () => {
    it('should chấp nhận https', () => {
        assert.equal(validate('https://app.lilog.vn/callback'), 'https://app.lilog.vn/callback');
    });

    it('should chấp nhận http://localhost cho môi trường dev', () => {
        assert.doesNotThrow(() => validate('http://localhost:3000/cb'));
        assert.doesNotThrow(() => validate('http://127.0.0.1:3000/cb'));
    });

    it('should reject http tới host bên ngoài', () => {
        assert.throws(() => validate('http://app.lilog.vn/cb'), /http/);
    });

    it('should reject wildcard — không có so khớp theo mẫu', () => {
        assert.throws(() => validate('https://*.lilog.vn/cb'), /wildcard/);
        assert.throws(() => validate('https://app.lilog.vn/cb*'), /wildcard/);
    });

    it('should reject URI có fragment', () => {
        assert.throws(() => validate('https://app.lilog.vn/cb#token'), /fragment/);
    });

    it('should reject chuỗi không phải URL', () => {
        assert.throws(() => validate('day khong phai url'), /không phải URL/);
    });

    it('should reject custom scheme không theo reverse-DNS (dễ bị app khác cướp)', () => {
        assert.throws(() => validate('myapp:/cb'), /scheme/);
        assert.doesNotThrow(() => validate('com.lilog.app:/oauth'));
    });

    it('should reject khoảng trắng thừa — khớp tuyệt đối nên một dấu cách là một URI khác', () => {
        assert.throws(() => validate(' https://app.lilog.vn/cb'), /khoảng trắng/);
    });

    it('should reject danh sách rỗng', () => {
        assert.throws(() => validateAll([]), /ít nhất 1/);
    });

    it('should reject URI khai trùng', () => {
        assert.throws(() => validateAll(['https://a.vn/c', 'https://a.vn/c']), /trùng/);
    });
});

function row(extra = {}) {
    return Object.assign({
        id: 1,
        client_id: 'portal',
        client_name: 'Cổng nội bộ',
        client_secret_enc: secretbox.seal(TEST_SECRET, 1, 'the-secret'),
        application_type: 'web',
        token_endpoint_auth_method: 'client_secret_basic',
        allowed_account_types: ['system'],
        required_permission: 'sys_manage',
        first_party: true,
        post_logout_redirect_uris: [],
        backchannel_logout_uri: null,
        active: true,
    }, extra);
}

describe('SSO nạp client vào provider', () => {
    it('should giải mã client_secret bằng KEK derive từ security.secret', () => {
        const meta = clients.toMetadata(row(), ['https://a.vn/cb'], TEST_SECRET);
        assert.equal(meta.client_secret, 'the-secret');
    });

    it('should giữ nguyên thuộc tính riêng của lilog để checkClientAccess dùng được', () => {
        const meta = clients.toMetadata(row(), ['https://a.vn/cb'], TEST_SECRET);
        assert.deepEqual(meta.allowed_account_types, ['system']);
        assert.equal(meta.required_permission, 'sys_manage');
        assert.equal(meta.first_party, true);
        for (const key of clients.EXTRA_PROPERTIES) {
            assert.ok(key in meta, `thiếu ${key} thì oidc-provider sẽ loại bỏ và kiểm soát truy cập biến mất`);
        }
    });

    it('should chỉ bật authorization_code, không implicit', () => {
        const meta = clients.toMetadata(row(), ['https://a.vn/cb'], TEST_SECRET);
        assert.deepEqual(meta.response_types, ['code']);
        assert.ok(!meta.grant_types.includes('implicit'));
        assert.ok(!meta.grant_types.includes('password'));
    });

    it('should reject client không có redirect_uri', () => {
        assert.throws(() => clients.toMetadata(row(), [], TEST_SECRET), /redirect_uri/);
    });

    it('should reject client confidential mà thiếu secret', () => {
        assert.throws(() => clients.toMetadata(row({ client_secret_enc: null }), ['https://a.vn/cb'], TEST_SECRET),
            /chưa có client_secret/);
    });

    it('should reject public client lại có secret — cấu hình mâu thuẫn', () => {
        const r = row({ token_endpoint_auth_method: 'none' });
        assert.throws(() => clients.toMetadata(r, ['https://a.vn/cb'], TEST_SECRET), /mâu thuẫn/);
    });

    it('should chấp nhận public client không secret', () => {
        const r = row({ token_endpoint_auth_method: 'none', client_secret_enc: null });
        const meta = clients.toMetadata(r, ['com.lilog.app:/oauth'], TEST_SECRET);
        assert.equal(meta.client_secret, undefined);
        assert.equal(meta.token_endpoint_auth_method, 'none');
    });

    it('should yêu cầu sid trong logout token khi có back-channel logout', () => {
        const meta = clients.toMetadata(row({ backchannel_logout_uri: 'https://a.vn/blo' }), ['https://a.vn/cb'], TEST_SECRET);
        assert.equal(meta.backchannel_logout_session_required, true);
    });

    it('should bỏ qua client hỏng cấu hình mà KHÔNG làm hỏng các client còn lại', async () => {
        const app = fakeApp({
            secret: TEST_SECRET,
            clients: [
                Object.assign(row({ id: 1, client_id: 'tot' }), { _redirect_uris: ['https://a.vn/cb'] }),
                Object.assign(row({ id: 2, client_id: 'hong', client_secret_enc: null }), { _redirect_uris: ['https://b.vn/cb'] }),
            ],
        });
        const loaded = await clients.loadAll(app);
        assert.deepEqual(loaded.map((c) => c.client_id), ['tot']);
        assert.ok(app.logger.entries.some((e) => e.level === 'error'), 'client hỏng phải để lại log');
    });
});

describe('SSO ghi cột JSONB xuống Postgres (regression)', () => {
    const { prepareValue } = require('pg/lib/utils');
    const SsoClient = require('../models/sso.client');
    const { serializeJsonb } = SsoClient;

    it('should reproduce: mảng JS đi thẳng vào pg thành array literal, KHÔNG phải JSON', () => {
        // Đây chính là lỗi 'invalid input syntax for type json': pg biến ['system'] thành
        // {"system"} — cú pháp mảng của Postgres, không phải JSON.
        const raw = prepareValue(['system']);
        assert.equal(raw, '{"system"}');
        assert.throws(() => JSON.parse(raw), 'nếu dòng này không ném thì test đã mất ý nghĩa');
    });

    it('should serialize cột JSONB thành JSON hợp lệ trước khi xuống pg', () => {
        const args = serializeJsonb({ allowed_account_types: ['system', 'member'] });
        assert.equal(typeof args.allowed_account_types, 'string');
        assert.deepEqual(JSON.parse(prepareValue(args.allowed_account_types)), ['system', 'member']);
    });

    it('should serialize cả post_logout_redirect_uris', () => {
        const args = serializeJsonb({ post_logout_redirect_uris: ['https://a.vn/out'] });
        assert.deepEqual(JSON.parse(args.post_logout_redirect_uris), ['https://a.vn/out']);
    });

    it('should để nguyên undefined (không đụng cột) và null (xoá giá trị)', () => {
        assert.equal('allowed_account_types' in serializeJsonb({}), false);
        assert.equal(serializeJsonb({ allowed_account_types: null }).allowed_account_types, null);
    });

    it('should không stringify hai lần khi giá trị đã là chuỗi', () => {
        const once = serializeJsonb({ allowed_account_types: ['system'] });
        const twice = serializeJsonb({ ...once });
        assert.equal(twice.allowed_account_types, once.allowed_account_types);
    });

    it('should áp dụng serialize trong write() — mọi đường ghi đều đi qua một chỗ', async () => {
        const fakeDb = { pool: {}, app: { logger: { info() {}, error() {}, debug() {}, warn() {} } } };
        const model = new SsoClient(fakeDb);

        let captured = null;
        model._write = async (args) => { captured = args; return { id: 1 } };

        await model.write({
            client_id: 'app-1',
            client_name: 'App 1',
            allowed_account_types: ['system'],
            post_logout_redirect_uris: ['https://a.vn/out'],
        }, {});

        assert.equal(typeof captured.allowed_account_types, 'string');
        assert.equal(typeof captured.post_logout_redirect_uris, 'string');
        assert.deepEqual(JSON.parse(captured.allowed_account_types), ['system']);
    });

    it('should validate TRƯỚC khi serialize — validate phải thấy mảng thật', async () => {
        const fakeDb = { pool: {}, app: { logger: { info() {}, error() {}, debug() {}, warn() {} } } };
        const model = new SsoClient(fakeDb);
        model._write = async () => ({ id: 1 });

        await assert.rejects(
            () => model.write({ allowed_account_types: ['khong_ton_tai'] }, {}),
            /không hợp lệ/);
        await assert.rejects(
            () => model.write({ allowed_account_types: [] }, {}),
            /không rỗng/);
    });
});
