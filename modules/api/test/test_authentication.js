const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const authentication = require('../authentication');

const _NO_USER = Symbol('no-user');

function makeLoginReq({ username, password, device, user: userOverride = _NO_USER, verifyResult = true, hashIsArgon2 = true } = {}) {
    const storedHash = hashIsArgon2 ? '$argon2id$v=19$m=65536,t=3$fakehash' : 'legacyhash';
    const foundUser = userOverride === _NO_USER ? {
        id: 42,
        username: username || 'testuser',
        active: true,
        password: storedHash,
    } : userOverride;
    return {
        body: { username, password, device },
        db: {
            getModel: () => ({
                findForAuth: async () => foundUser,
                _write: async () => {},
            }),
            redis: {
                set: async () => 'OK',
            },
        },
        core: {
            auth: {
                verify: async () => verifyResult,
                hashAsync: async () => '$argon2id$v=19$m=65536,t=3$newhash',
            },
            config: {
                security: { secret: 'VGVzdFNlY3JldEZvclRlc3Rpbmc=' },
            },
            logger: { error: () => {} },
        },
    };
}

function makeRes() {
    const res = {
        _status: 200,
        _body: null,
        status(code) { this._status = code; return this; },
        json(body) { this._body = body; return this; },
    };
    return res;
}

// ─── login ───
describe('authentication.login', () => {
    it('should return JWT token on valid credentials', async () => {
        const req = makeLoginReq({ username: 'admin', password: 'secret' });
        const res = makeRes();
        await authentication.login(req, res, () => {});
        assert.ok(res._body.token);
        assert.ok(typeof res._body.exp === 'number');
    });

    it('should return null refreshToken when no device provided', async () => {
        const req = makeLoginReq({ username: 'admin', password: 'secret' });
        const res = makeRes();
        await authentication.login(req, res, () => {});
        assert.equal(res._body.refreshToken, null);
    });

    it('should return refreshToken when device is provided', async () => {
        const req = makeLoginReq({ username: 'admin', password: 'secret', device: 'mobile-app-v1' });
        const res = makeRes();
        await authentication.login(req, res, () => {});
        assert.ok(res._body.refreshToken);
        assert.ok(res._body.refreshToken.startsWith('42.'));
    });

    it('should return 401 when user not found', async () => {
        const req = makeLoginReq({ username: 'nobody', password: 'x', user: null });
        const res = makeRes();
        await authentication.login(req, res, () => {});
        assert.equal(res._status, 401);
    });

    it('should return 401 when password wrong', async () => {
        const req = makeLoginReq({ username: 'admin', password: 'wrong', verifyResult: false });
        const res = makeRes();
        await authentication.login(req, res, () => {});
        assert.equal(res._status, 401);
    });

    it('should rehash legacy password on successful login', async () => {
        let rehashed = false;
        const req = makeLoginReq({ username: 'admin', password: 'secret', hashIsArgon2: false });
        req.db.getModel = () => ({
            findForAuth: async () => ({
                id: 42,
                username: 'admin',
                active: true,
                password: 'legacyhash',
            }),
            _write: async () => { rehashed = true; },
        });
        const res = makeRes();
        await authentication.login(req, res, () => {});
        assert.ok(res._body.token, 'should still return token');
        assert.ok(rehashed, 'should have called _write to store new hash');
    });

    it('should reject device shorter than 5 chars — no refreshToken', async () => {
        const req = makeLoginReq({ username: 'admin', password: 'secret', device: 'abc' });
        const res = makeRes();
        await authentication.login(req, res, () => {});
        assert.equal(res._body.refreshToken, null);
    });
});

// ─── refreshToken ───
describe('authentication.refreshToken', () => {
    function makeRefreshReq({ refreshToken, device, storedToken, userActive = true } = {}) {
        const userId = refreshToken ? refreshToken.split('.')[0] : '42';
        return {
            body: { refreshToken, device },
            db: {
                getModel: () => ({
                    findById: async () => ({ id: userId, active: userActive }),
                }),
                redis: {
                    get: async () => storedToken || refreshToken,
                    set: async () => 'OK',
                },
            },
            core: {
                config: { security: { secret: 'VGVzdFNlY3JldEZvclRlc3Rpbmc=' } },
                logger: { error: () => {} },
            },
        };
    }

    it('should return new JWT and refreshToken on valid token', async () => {
        const req = makeRefreshReq({
            refreshToken: '42.abc123validhash',
            device: 'mobile-app-v1',
            storedToken: '42.abc123validhash',
        });
        const res = makeRes();
        await authentication.refreshToken(req, res, () => {});
        assert.ok(res._body.token);
        assert.ok(res._body.refreshToken);
    });

    it('should return 401 when refreshToken is missing', async () => {
        const req = makeRefreshReq({ device: 'mobile-app-v1' });
        const res = makeRes();
        await authentication.refreshToken(req, res, () => {});
        assert.equal(res._status, 401);
    });

    it('should return 401 when device is missing', async () => {
        const req = makeRefreshReq({ refreshToken: '42.somehash' });
        const res = makeRes();
        await authentication.refreshToken(req, res, () => {});
        assert.equal(res._status, 401);
    });

    it('should return 401 when stored token does not match', async () => {
        const req = makeRefreshReq({
            refreshToken: '42.submittedhash',
            device: 'mobile-app-v1',
            storedToken: '42.differenthash',
        });
        const res = makeRes();
        await authentication.refreshToken(req, res, () => {});
        assert.equal(res._status, 401);
    });

    it('should return 401 when user is inactive', async () => {
        const req = makeRefreshReq({
            refreshToken: '42.validhash',
            device: 'mobile-app-v1',
            storedToken: '42.validhash',
            userActive: false,
        });
        const res = makeRes();
        await authentication.refreshToken(req, res, () => {});
        assert.equal(res._status, 401);
    });

    it('should return 401 when device name is too short', async () => {
        const req = makeRefreshReq({
            refreshToken: '42.validhash',
            device: 'ab',
        });
        const res = makeRes();
        await authentication.refreshToken(req, res, () => {});
        assert.equal(res._status, 401);
    });
});
