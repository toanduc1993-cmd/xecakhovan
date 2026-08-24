const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { RedisAdapter, setClient, accountKeyFor } = require('../lib/adapter');
const { FakeRedis } = require('./helpers');

let redis;
beforeEach(() => { redis = new FakeRedis(); setClient(redis); });

describe('SSO adapter lưu artifact của oidc-provider', () => {
    it('should ghi rồi đọc lại đúng payload', async () => {
        const a = new RedisAdapter('AccessToken');
        await a.upsert('tok1', { accountId: 'sub-1', scope: 'openid' }, 60);
        assert.deepEqual(await a.find('tok1'), { accountId: 'sub-1', scope: 'openid' });
    });

    it('should trả undefined khi không có bản ghi', async () => {
        assert.equal(await new RedisAdapter('AccessToken').find('khong-ton-tai'), undefined);
    });

    it('should trả undefined sau khi khoá hết hạn', async () => {
        const a = new RedisAdapter('AccessToken');
        await a.upsert('tok1', { accountId: 'sub-1' }, 1);
        await redis.expireNow('sso:AccessToken:tok1');
        assert.equal(await a.find('tok1'), undefined);
    });

    it('should xoá được bản ghi', async () => {
        const a = new RedisAdapter('AccessToken');
        await a.upsert('tok1', { accountId: 'sub-1' }, 60);
        await a.destroy('tok1');
        assert.equal(await a.find('tok1'), undefined);
    });

    it('should tra được theo uid (dùng cho Session)', async () => {
        const a = new RedisAdapter('Session');
        await a.upsert('sess1', { uid: 'uid-abc', accountId: 'sub-1' }, 60);
        const found = await a.findByUid('uid-abc');
        assert.equal(found.accountId, 'sub-1');
    });

    it('should tra được theo userCode', async () => {
        const a = new RedisAdapter('DeviceCode');
        await a.upsert('d1', { userCode: 'ABCD-1234' }, 60);
        assert.equal((await a.findByUserCode('ABCD-1234')).userCode, 'ABCD-1234');
    });
});

describe('SSO adapter consume (chống dùng lại authorization code)', () => {
    it('should đánh dấu consumed thay vì xoá, để oidc-provider phát hiện replay', async () => {
        const a = new RedisAdapter('AuthorizationCode');
        await a.upsert('code1', { accountId: 'sub-1' }, 60);
        await a.consume('code1');

        const found = await a.find('code1');
        assert.ok(found, 'bản ghi phải CÒN sau khi consume — mất nó là mất khả năng phát hiện replay');
        assert.equal(typeof found.consumed, 'number');
        assert.ok(found.consumed > 0);
    });

    it('should để consumed undefined khi chưa consume', async () => {
        const a = new RedisAdapter('AuthorizationCode');
        await a.upsert('code2', { accountId: 'sub-1' }, 60);
        assert.equal((await a.find('code2')).consumed, undefined);
    });
});

describe('SSO adapter revokeByGrantId', () => {
    it('should thu hồi mọi artifact thuộc cùng một grant', async () => {
        const at = new RedisAdapter('AccessToken');
        const rt = new RedisAdapter('RefreshToken');
        await at.upsert('a1', { grantId: 'g1', accountId: 'sub-1' }, 60);
        await rt.upsert('r1', { grantId: 'g1', accountId: 'sub-1' }, 600);
        await at.upsert('a2', { grantId: 'g2', accountId: 'sub-1' }, 60);

        await at.revokeByGrantId('g1');

        assert.equal(await at.find('a1'), undefined);
        assert.equal(await rt.find('r1'), undefined);
        assert.ok(await at.find('a2'), 'grant khác không được đụng tới');
    });

    it('should nới TTL của danh sách grant theo artifact sống lâu nhất', async () => {
        const at = new RedisAdapter('AccessToken');
        const rt = new RedisAdapter('RefreshToken');
        await at.upsert('a1', { grantId: 'g1' }, 60);
        await rt.upsert('r1', { grantId: 'g1' }, 600);
        // Danh sách hết hạn trước refresh token thì revoke sẽ bỏ sót nó.
        assert.equal(await redis.ttl('sso:grant:g1'), 600);
    });
});

describe('SSO adapter chỉ mục phiên theo tài khoản', () => {
    it('should liệt kê mọi phiên của một tài khoản', async () => {
        const s = new RedisAdapter('Session');
        await s.upsert('sess1', { accountId: 'sub-1', uid: 'u1' }, 60);
        await s.upsert('sess2', { accountId: 'sub-1', uid: 'u2' }, 60);
        await s.upsert('sess3', { accountId: 'sub-2', uid: 'u3' }, 60);

        assert.deepEqual((await RedisAdapter.sessionIdsForAccount('sub-1')).sort(), ['sess1', 'sess2']);
        assert.deepEqual(await RedisAdapter.sessionIdsForAccount('sub-2'), ['sess3']);
    });

    it('should khử trùng khi một phiên được upsert nhiều lần', async () => {
        const s = new RedisAdapter('Session');
        await s.upsert('sess1', { accountId: 'sub-1' }, 60);
        await s.upsert('sess1', { accountId: 'sub-1', authorizations: {} }, 60);
        assert.deepEqual(await RedisAdapter.sessionIdsForAccount('sub-1'), ['sess1']);
    });

    it('should gỡ khỏi chỉ mục khi phiên bị huỷ', async () => {
        const s = new RedisAdapter('Session');
        await s.upsert('sess1', { accountId: 'sub-1' }, 60);
        await s.destroy('sess1');
        assert.deepEqual(await RedisAdapter.sessionIdsForAccount('sub-1'), []);
    });

    it('should KHÔNG lập chỉ mục cho loại artifact khác Session', async () => {
        await new RedisAdapter('AccessToken').upsert('a1', { accountId: 'sub-9' }, 60);
        assert.deepEqual(await redis.lrange(accountKeyFor('sub-9'), 0, -1), []);
    });
});

describe('SSO adapter khi chưa cấu hình client', () => {
    it('should reject setClient(null) thay vì chạy tiếp im lặng', () => {
        assert.throws(() => setClient(null), /thiếu redis client/);
    });
});
