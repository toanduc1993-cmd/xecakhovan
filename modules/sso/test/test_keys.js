const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const keys = require('../lib/keys');
const secretbox = require('../lib/secretbox');
const { TEST_SECRET, SHORT_REAL_SECRET } = require('./helpers');

describe('SSO keys derive từ config.security.secret', () => {
    it('should sinh cùng một khoá khi secret và version không đổi', () => {
        const a = keys.jwks(TEST_SECRET, 1);
        const b = keys.jwks(TEST_SECRET, 1);
        assert.deepEqual(a, b);
    });

    it('should sinh khoá khác khi đổi sso_key_version', () => {
        const v1 = keys.privateJwk(TEST_SECRET, 1);
        const v2 = keys.privateJwk(TEST_SECRET, 2);
        assert.notEqual(v1.x, v2.x);
        assert.notEqual(v1.kid, v2.kid);
    });

    it('should sinh khoá khác khi đổi security.secret', () => {
        const other = crypto.randomBytes(32).toString('base64url');
        assert.notEqual(keys.privateJwk(TEST_SECRET, 1).x, keys.privateJwk(other, 1).x);
    });

    it('should tách miền: cùng secret nhưng khác info thì khác khoá hoàn toàn', () => {
        const sig = keys.derive(TEST_SECRET, keys.INFO.SIGNING(1)).toString('hex');
        const cookie = keys.derive(TEST_SECRET, keys.INFO.COOKIE(1)).toString('hex');
        const kek = keys.derive(TEST_SECRET, keys.INFO.CLIENT_SECRET_KEK(1)).toString('hex');
        assert.equal(new Set([sig, cookie, kek]).size, 3);
    });

    it('should giữ khoá version trước trong JWKS để RP cache cũ còn verify được', () => {
        const v1 = keys.jwks(TEST_SECRET, 1);
        const v2 = keys.jwks(TEST_SECRET, 2);
        assert.equal(v1.length, 1, 'version 1 thì chưa có khoá cũ');
        assert.equal(v2.length, 2);
        assert.equal(v2[0].kid, keys.privateJwk(TEST_SECRET, 2).kid, 'khoá mới phải đứng đầu để dùng ký');
        assert.equal(v2[1].kid, v1[0].kid);
    });

    it('should sinh khoá Ed25519 ký/xác thực được', () => {
        const key = keys.signingKey(TEST_SECRET, 1);
        const msg = Buffer.from('id-token');
        const sig = crypto.sign(null, msg, key);
        assert.equal(crypto.verify(null, msg, crypto.createPublicKey(key), sig), true);
    });

    it('should reject secret trùng giá trị mẫu trong config/template.js', () => {
        assert.throws(() => keys.assertSecret('a-very-secure-secret'), /giá trị mẫu/);
    });

    it('should reject secret ngắn hơn ngưỡng cứng', () => {
        assert.throws(() => keys.assertSecret('abc12345'), /tối thiểu/);
    });

    it('should reject sso_key_version không hợp lệ', () => {
        assert.throws(() => keys.jwks(TEST_SECRET, 0), /sso_key_version/);
        assert.throws(() => keys.jwks(TEST_SECRET, 1.5), /sso_key_version/);
    });

    it('should chấp nhận secret 21 ký tự đang dùng thật, kèm cảnh báo', () => {
        assert.doesNotThrow(() => keys.assertSecret(SHORT_REAL_SECRET));
        const warning = keys.secretWarning(SHORT_REAL_SECRET);
        assert.ok(warning && warning.includes('21 byte'), 'phải cảnh báo độ dài');
    });

    it('should cảnh báo mạnh hơn với chuỗi nghèo loại ký tự (dấu hiệu người đặt)', () => {
        const warning = keys.secretWarning('toi-yeu-cong-ty-liberico');
        assert.ok(warning.includes('loại ký tự'));
    });

    it('should không cảnh báo với secret ngẫu nhiên 32 byte', () => {
        assert.equal(keys.secretWarning(crypto.randomBytes(32).toString('base64url')), null);
    });
});

describe('SSO secretbox bọc client_secret', () => {
    it('should mở lại đúng nội dung đã bọc', () => {
        const token = secretbox.seal(TEST_SECRET, 1, 'client-secret-abc');
        assert.equal(secretbox.open(TEST_SECRET, token), 'client-secret-abc');
    });

    it('should sinh ciphertext khác nhau cho cùng plaintext (IV ngẫu nhiên)', () => {
        assert.notEqual(secretbox.seal(TEST_SECRET, 1, 'x'), secretbox.seal(TEST_SECRET, 1, 'x'));
    });

    it('should reject khi KEK sai', () => {
        const token = secretbox.seal(TEST_SECRET, 1, 'x');
        assert.throws(() => secretbox.open(crypto.randomBytes(32).toString('base64url'), token));
    });

    it('should reject khi ciphertext bị sửa', () => {
        const parts = secretbox.seal(TEST_SECRET, 1, 'x').split('.');
        parts[3] = Buffer.from('tampered').toString('base64url');
        assert.throws(() => secretbox.open(TEST_SECRET, parts.join('.')));
    });

    it('should reject token sai định dạng', () => {
        assert.throws(() => secretbox.open(TEST_SECRET, 'khong-phai-token'), /định dạng/);
    });
});
