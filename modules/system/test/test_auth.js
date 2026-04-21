const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const Auth = require('../../../core/auth');

// sjcl requires base64-compatible string for the secret (used as PBKDF2 salt)
const config = {
    secret: 'VGVzdFNlY3JldEZvclRlc3Rpbmc=',
    iterations: 92,
    permissionsize: 128,
};

function makeAuth() {
    return new Auth({ config }, config);
}

function makeAuthWithApp({ roles = [], userRecord = null, findByIdThrows = false } = {}) {
    const mockApp = {
        config,
        view_basedir: '/views',
        db: {
            search: async () => roles,
            getModel: (name) => ({
                get_roles: async () => roles,
                _write: async () => {},
                last_login: () => {},
                login_failed: () => {},
                read: async () => {
                    if (findByIdThrows) throw new Error('DB error');
                    return userRecord ? [userRecord] : [];
                },
                write: async () => {},
            }),
        },
    };
    const auth = new Auth(mockApp, config);
    auth.register('sale', { VIEW: { id: 'sale_view' }, EDIT: { id: 'sale_edit' } });
    return auth;
}

// ─── hash / hashAsync / verify ───
describe('Auth password hashing', () => {
    it('hashAsync returns argon2id string', async () => {
        const auth = makeAuth();
        const hash = await auth.hashAsync('mypassword');
        assert.ok(hash.startsWith('$argon2id$'), `expected argon2id prefix, got: ${hash.substring(0, 20)}`);
    });

    it('verify returns true for correct argon2id hash', async () => {
        const auth = makeAuth();
        const hash = await auth.hashAsync('correct');
        const ok = await auth.verify(hash, 'correct');
        assert.equal(ok, true);
    });

    it('verify returns false for wrong password against argon2id hash', async () => {
        const auth = makeAuth();
        const hash = await auth.hashAsync('correct');
        const ok = await auth.verify(hash, 'wrong');
        assert.equal(ok, false);
    });

    it('verify returns true for legacy pbkdf2 hash with correct password', async () => {
        const auth = makeAuth();
        const legacyHash = auth.hash('legacypass');
        assert.ok(!legacyHash.startsWith('$argon2'), 'legacy hash should not be argon2');
        const ok = await auth.verify(legacyHash, 'legacypass');
        assert.equal(ok, true);
    });

    it('verify returns false for legacy pbkdf2 hash with wrong password', async () => {
        const auth = makeAuth();
        const legacyHash = auth.hash('legacypass');
        const ok = await auth.verify(legacyHash, 'wrongpass');
        assert.equal(ok, false);
    });

    it('verify returns false for null stored hash', async () => {
        const auth = makeAuth();
        const ok = await auth.verify(null, 'anypassword');
        assert.equal(ok, false);
    });

    it('verify returns false for null plaintext', async () => {
        const auth = makeAuth();
        const hash = await auth.hashAsync('something');
        const ok = await auth.verify(hash, null);
        assert.equal(ok, false);
    });

    it('hash throws for empty string', () => {
        const auth = makeAuth();
        assert.throws(() => auth.hash(''), /Expect string for hash/);
    });

    it('hashAsync throws for falsy input', async () => {
        const auth = makeAuth();
        await assert.rejects(auth.hashAsync(''), /Expect string for hash/);
    });
});

// ─── Permissions ───
describe('Auth permission system', () => {
    it('grant sets permission bit and user_can returns true', () => {
        const auth = makeAuth();
        auth.register('test', { VIEW: { id: 'test.view' }, EDIT: { id: 'test.edit' } });

        const user = { admin: false };
        auth.grant(user, 'test.view');
        assert.equal(auth.user_can(user, 'test.view'), true);
        assert.equal(auth.user_can(user, 'test.edit'), false);
    });

    it('admin user bypasses permission check', () => {
        const auth = makeAuth();
        auth.register('test', { VIEW: { id: 'test.view2' } });

        const user = { admin: true };
        assert.equal(auth.user_can(user, 'test.view2'), true);
        assert.equal(auth.user_can(user, 'nonexistent.perm'), true);
    });

    it('user_can returns false for null user', () => {
        const auth = makeAuth();
        assert.equal(auth.user_can(null, 'anything'), false);
    });

    it('user_can returns false for user with no permissions', () => {
        const auth = makeAuth();
        auth.register('test', { VIEW: { id: 'test.view3' } });
        const user = { admin: false };
        assert.equal(auth.user_can(user, 'test.view3'), false);
    });

    it('grant via action object works', () => {
        const auth = makeAuth();
        const action = { id: 'test.obj_action' };
        auth.register('test', { OBJ: action });

        const user = { admin: false };
        auth.grant(user, action);
        assert.equal(auth.user_can(user, action), true);
    });

    it('footprint changes when new permissions registered', () => {
        const auth = makeAuth();
        const fp1 = auth.footprint;
        auth.register('mod1', { A: { id: 'mod1.a' } });
        const fp2 = auth.footprint;
        assert.notEqual(fp1, fp2);
    });
});

// ─── user_can with numeric and unregistered action ───
describe('Auth user_can — action type variants', () => {
    it('user_can works with numeric action id', () => {
        const auth = makeAuth();
        auth.register('num', { A: { id: 'num.a' } });
        const user = { admin: false };
        auth.grant(user, 'num.a');
        const numId = auth.permissionKey['num.a'];
        assert.equal(auth.user_can(user, numId), true);
        assert.equal(auth.user_can(user, numId + 100), false);
    });

    it('user_can returns false for unknown action type', () => {
        const auth = makeAuth();
        const user = { admin: false, permissions: {} };
        assert.equal(auth.user_can(user, undefined), false);
    });
});

// ─── serializeUser / deserializeUser ───
describe('Auth serialize/deserialize', () => {
    it('serializeUser passes user.id to done', () => {
        const auth = makeAuth();
        let result = null;
        auth.serializeUser({ id: 42, username: 'test' }, (err, id) => {
            result = { err, id };
        });
        assert.equal(result.err, null);
        assert.equal(result.id, 42);
    });

    it('deserializeUser resolves user without password', async () => {
        const user = { id: 1, username: 'alice', password: 'secret', party_id_avatar: '/img/a.jpg' };
        const auth = makeAuthWithApp({ userRecord: user });
        await new Promise((resolve) => {
            auth.deserializeUser(1, (err, u) => {
                assert.equal(err, null);
                assert.equal(u.password, undefined);
                assert.equal(u.avatar, '/img/a.jpg');
                resolve();
            });
        });
    });

    it('deserializeUser returns error when user not found', async () => {
        const auth = makeAuthWithApp({ userRecord: null });
        await new Promise((resolve) => {
            auth.deserializeUser(999, (err) => {
                assert.ok(err instanceof Error);
                resolve();
            });
        });
    });

    it('deserializeUser returns error on DB failure', async () => {
        const auth = makeAuthWithApp({ findByIdThrows: true });
        await new Promise((resolve) => {
            auth.deserializeUser(1, (err) => {
                assert.ok(err instanceof Error);
                resolve();
            });
        });
    });
});

// ─── get_permission_dict ───
describe('Auth get_permission_dict', () => {
    it('builds BitArray with granted permissions', async () => {
        const auth = makeAuthWithApp({
            roles: [
                { role_id_granted: 'sale_view' },
                { role_id_granted: null },
                { role_id_granted: '' },
            ],
        });
        const perms = await auth.get_permission_dict(1);
        const user = { permissions: perms, admin: false };
        assert.equal(auth.user_can(user, 'sale_view'), true);
        assert.equal(auth.user_can(user, 'sale_edit'), false);
    });

    it('returns empty BitArray when no roles granted', async () => {
        const auth = makeAuthWithApp({ roles: [] });
        const perms = await auth.get_permission_dict(1);
        const user = { permissions: perms, admin: false };
        assert.equal(auth.user_can(user, 'sale_view'), false);
    });
});

// ─── authenticated middleware ───
describe('Auth authenticated middleware', () => {
    it('redirects to login and saves return_url when no user', () => {
        const auth = makeAuth();
        let redirected = null;
        const req = { user: null, session: {}, originalUrl: '/dashboard' };
        const res = { redirect: (url) => { redirected = url; } };
        auth.authenticated(req, res, () => {});
        assert.equal(redirected, '/system/login');
        assert.equal(req.session.return_url, '/dashboard');
    });

    it('does not overwrite return_url if already set', () => {
        const auth = makeAuth();
        const req = { user: null, session: { return_url: '/existing' }, originalUrl: '/other' };
        const res = { redirect: () => {} };
        auth.authenticated(req, res, () => {});
        assert.equal(req.session.return_url, '/existing');
    });

    it('calls next when user is present and no force_change_password', () => {
        const auth = makeAuth();
        let nextCalled = false;
        const req = {
            user: { force_change_password: false },
            session: {},
            originalUrl: '/dashboard',
            _url: () => '/user/profile',
        };
        auth.authenticated(req, {}, () => { nextCalled = true; });
        assert.ok(nextCalled);
    });

    it('redirects to profile when force_change_password is true', () => {
        const auth = makeAuth();
        let redirected = null;
        const profileUrl = '/user/update-password';
        const req = {
            user: { force_change_password: true },
            session: {},
            originalUrl: '/dashboard',
            _url: (name) => name === 'user-update-my-password' ? profileUrl : '/user/profile',
        };
        const res = { redirect: (url) => { redirected = url; } };
        auth.authenticated(req, res, () => {});
        assert.equal(redirected, '/user/profile');
    });
});

// ─── middleware() Express handler ───
describe('Auth middleware()', () => {
    function makeMiddlewareReq(user = null, sessionPermissions = null) {
        return {
            user,
            session: sessionPermissions
                ? { permissions: sessionPermissions, permissionfp: 'somefp' }
                : {},
            path: '/test',
            query: {},
            originalUrl: '/test',
        };
    }
    function makeMiddlewareRes() {
        const res = {
            locals: {},
            _listeners: {},
            on(event, fn) { this._listeners[event] = fn; },
            removeListener() {},
        };
        return res;
    }

    it('sets req.core and calls next for guest (no user)', async () => {
        const auth = makeAuthWithApp();
        const mw = auth.middleware();
        const req = makeMiddlewareReq(null);
        const res = makeMiddlewareRes();
        let nextCalled = false;
        await mw(req, res, () => { nextCalled = true; });
        assert.ok(nextCalled);
        assert.equal(res.locals.username, 'Guest');
        assert.equal(req.core, auth.app);
    });

    it('sets res.locals.username for authenticated user', async () => {
        const auth = makeAuthWithApp({ roles: [] });
        const mw = auth.middleware();
        const user = { username: 'alice', roles: [], admin: false };
        const req = makeMiddlewareReq(user);
        const res = makeMiddlewareRes();
        await mw(req, res, () => {});
        assert.equal(res.locals.username, 'alice');
    });

    it('req.allowTo returns true for admin user', async () => {
        const auth = makeAuthWithApp({ roles: [] });
        const mw = auth.middleware();
        const user = { username: 'admin', roles: [], admin: true };
        const req = makeMiddlewareReq(user);
        const res = makeMiddlewareRes();
        await mw(req, res, () => {});
        assert.equal(req.allowTo('any_permission'), true);
    });

    it('req.allowTo returns false when no user', async () => {
        const auth = makeAuthWithApp();
        const mw = auth.middleware();
        const req = makeMiddlewareReq(null);
        const res = makeMiddlewareRes();
        await mw(req, res, () => {});
        assert.equal(req.allowTo('any'), false);
    });

    it('req.required throws AccessError when permission denied', async () => {
        const auth = makeAuthWithApp({ roles: [] });
        const mw = auth.middleware();
        const user = { username: 'user1', roles: [], admin: false };
        const req = makeMiddlewareReq(user);
        const res = makeMiddlewareRes();
        await mw(req, res, () => {});
        assert.throws(() => req.required({ id: 'sale_view' }), /Access denied/);
    });

    it('req.required does not throw when user has permission', async () => {
        const auth = makeAuthWithApp({ roles: [] });
        auth.register('test_mw', { PERM: { id: 'test_mw_perm' } });
        const mw = auth.middleware();
        const user = { username: 'user1', roles: [], admin: false };
        const req = makeMiddlewareReq(user);
        const res = makeMiddlewareRes();
        await mw(req, res, () => {});
        auth.grant(user, 'test_mw_perm');
        assert.doesNotThrow(() => req.required({ id: 'test_mw_perm' }));
    });

    it('req.isInRole returns true when user has role', async () => {
        const auth = makeAuthWithApp({ roles: [] });
        const mw = auth.middleware();
        const user = { username: 'user1', roles: [5, 10], admin: false };
        const req = makeMiddlewareReq(user);
        const res = makeMiddlewareRes();
        await mw(req, res, () => {});
        assert.equal(req.isInRole(5), true);
        assert.equal(req.isInRole(99), false);
    });
});

// ─── LocalStrategy callback ───
describe('Auth LocalStrategy callback', () => {
    it('returns user on valid argon2 password', async () => {
        const hash = await new (makeAuth().constructor)({ config }, config).hashAsync('correct');
        const auth = makeAuthWithApp({
            roles: [{ id: 1, username: 'alice', password: hash, active: true }],
        });
        auth.app.db.getModel = () => ({
            findForAuth: async () => ({ id: 1, username: 'alice', password: hash }),
            last_login: () => {},
            login_failed: () => {},
            _write: async () => {},
        });
        const strategy = auth.LocalStrategy();
        await new Promise((resolve) => {
            strategy._verify('alice', 'correct', (err, user) => {
                assert.equal(err, null);
                assert.ok(user);
                assert.equal(user.username, 'alice');
                resolve();
            });
        });
    });

    it('returns false on wrong password', async () => {
        const hash = await new (makeAuth().constructor)({ config }, config).hashAsync('correct');
        const auth = makeAuthWithApp();
        auth.app.db.getModel = () => ({
            findForAuth: async () => ({ id: 1, username: 'alice', password: hash }),
            last_login: () => {},
            login_failed: () => {},
            _write: async () => {},
        });
        const strategy = auth.LocalStrategy();
        await new Promise((resolve) => {
            strategy._verify('alice', 'wrong', (err, user) => {
                assert.equal(err, null);
                assert.equal(user, false);
                resolve();
            });
        });
    });

    it('returns false when user not found', async () => {
        const auth = makeAuthWithApp();
        auth.app.db.getModel = () => ({
            findForAuth: async () => null,
            login_failed: () => {},
        });
        const strategy = auth.LocalStrategy();
        await new Promise((resolve) => {
            strategy._verify('nobody', 'pass', (err, user) => {
                assert.equal(user, false);
                resolve();
            });
        });
    });

    it('passes error to done on DB failure', async () => {
        const auth = makeAuthWithApp();
        auth.app.db.getModel = () => ({
            findForAuth: async () => { throw new Error('DB down'); },
            login_failed: () => {},
        });
        const strategy = auth.LocalStrategy();
        await new Promise((resolve) => {
            strategy._verify('alice', 'pass', (err, user) => {
                assert.ok(err instanceof Error);
                resolve();
            });
        });
    });
});

// ─── middleware() — req.allowTo action type variants (lines 146-156) ───
describe('Auth middleware() — req.allowTo type variants', () => {
    it('req.allowTo works with string action for non-admin', async () => {
        const auth = makeAuthWithApp({ roles: [] });
        const mw = auth.middleware();
        const user = { username: 'bob', roles: [], admin: false };
        const req = { user, session: {}, path: '/t', query: {}, originalUrl: '/t' };
        const res = { locals: {}, _listeners: {}, on(e, fn) { this._listeners[e] = fn; }, removeListener() {} };
        await mw(req, res, () => {});
        assert.equal(req.allowTo('sale_view'), false);
        auth.grant(user, 'sale_view');
        assert.equal(req.allowTo('sale_view'), true);
    });

    it('req.allowTo works with numeric action id for non-admin', async () => {
        const auth = makeAuthWithApp({ roles: [] });
        const mw = auth.middleware();
        const user = { username: 'bob2', roles: [], admin: false };
        const req = { user, session: {}, path: '/t', query: {}, originalUrl: '/t' };
        const res = { locals: {}, _listeners: {}, on(e, fn) { this._listeners[e] = fn; }, removeListener() {} };
        await mw(req, res, () => {});
        const numId = auth.permissionKey['sale_view'];
        assert.equal(req.allowTo(numId), false);
        auth.grant(user, 'sale_view');
        assert.equal(req.allowTo(numId), true);
    });

    it('req.allowTo returns false for unknown action type (fallthrough)', async () => {
        const auth = makeAuthWithApp({ roles: [] });
        const mw = auth.middleware();
        const user = { username: 'bob3', roles: [], admin: false };
        const req = { user, session: {}, path: '/t', query: {}, originalUrl: '/t' };
        const res = { locals: {}, _listeners: {}, on(e, fn) { this._listeners[e] = fn; }, removeListener() {} };
        await mw(req, res, () => {});
        assert.equal(req.allowTo(undefined), false);
    });

    it('req.isInRole returns false when user has no roles array', async () => {
        const auth = makeAuthWithApp({ roles: [] });
        const mw = auth.middleware();
        const user = { username: 'noroles', admin: false };
        const req = { user, session: {}, path: '/t', query: {}, originalUrl: '/t' };
        const res = { locals: {}, _listeners: {}, on(e, fn) { this._listeners[e] = fn; }, removeListener() {} };
        await mw(req, res, () => {});
        assert.equal(req.isInRole(1), false);
    });

    it('loads permissions from session cache when fingerprint matches', async () => {
        const BitArray = require('bit-array');
        const auth = makeAuthWithApp({ roles: [] });
        let dbSearchCalled = false;
        auth.app.db.search = async () => { dbSearchCalled = true; return []; };

        const hexPerms = new BitArray(auth.permissionSize).toHexString();
        const mw = auth.middleware();
        const user = { username: 'cached', roles: [], admin: false };
        const req = {
            user,
            session: { permissions: hexPerms, permissionfp: auth.footprint },
            path: '/t', query: {}, originalUrl: '/t',
        };
        const res = { locals: {}, _listeners: {}, on(e, fn) { this._listeners[e] = fn; }, removeListener() {} };
        await mw(req, res, () => {});
        assert.equal(dbSearchCalled, false, 'DB should not be queried when session cache is valid');
        assert.ok(req.user.permissions);
    });

    it('loads permissions from DB roles when session cache is absent (lines 126-136)', async () => {
        const auth = makeAuthWithApp({ roles: [] });
        // Return a role with granted permissions; user is in that role
        auth.app.db.search = async () => [
            { id: 10, granted: 'sale_view,sale_edit' },
            { id: 11, granted: null },       // no grants → continue branch
            { id: 12, granted: 'sale_view' }, // user not in this role → skip branch
        ];

        const mw = auth.middleware();
        const user = { username: 'roleuser', roles: [10], admin: false };
        const req = { user, session: {}, path: '/t', query: {}, originalUrl: '/t' };
        const res = { locals: {}, _listeners: {}, on(e, fn) { this._listeners[e] = fn; }, removeListener() {} };
        await mw(req, res, () => {});
        // sale_view is registered in makeAuthWithApp → bit should be set
        assert.equal(req.allowTo('sale_view'), true);
        assert.equal(req.allowTo('sale_edit'), true);
    });

    it('afterResponse fires usage logging on finish event', async () => {
        const auth = makeAuthWithApp({ roles: [] });
        let usageWritten = false;
        auth.app.db.getModel = (name) => {
            if (name === 'sys.usage') return { write: async () => { usageWritten = true; } };
            return { _write: async () => {}, last_login: () => {}, login_failed: () => {}, read: async () => [], get_roles: async () => [] };
        };

        const mw = auth.middleware();
        const req = { user: null, session: {}, path: '/done', query: {}, originalUrl: '/done' };
        const listeners = [];
        const res = {
            locals: {},
            on(event, fn) { listeners.push([event, fn]); },
            removeListener() {},
        };
        await mw(req, res, () => {});
        for (const [, fn] of listeners) fn();
        await new Promise(r => setImmediate(r));
        assert.equal(usageWritten, true);
    });
});

// ─── register() permissionSize expansion (lines 30-31) ───
describe('Auth register — permissionSize expansion', () => {
    it('expands permissionSize when registered count exceeds initial size', () => {
        const auth = makeAuth();
        auth.permissionSize = 4;
        auth.permissionCount = 0;
        const perms = {};
        for (let i = 0; i < 6; i++) perms[`P${i}`] = { id: `expand.p${i}` };
        auth.register('expand_test', perms);
        assert.ok(auth.permissionSize >= auth.permissionCount, 'size should accommodate all permissions');
        assert.ok(auth.permissionSize > 4, 'size should have been expanded');
    });
});

// ─── LocalStrategy — pbkdf2 → argon2 migration (lines 219-221) ───
describe('Auth LocalStrategy — pbkdf2 migration', () => {
    it('migrates legacy hash to argon2id on successful login', async () => {
        const legacyHash = makeAuth().hash('mypassword');
        const auth = makeAuthWithApp();
        let writtenData = null;
        auth.app.db.getModel = () => ({
            findForAuth: async () => ({ id: 5, username: 'legacy', password: legacyHash }),
            last_login: () => {},
            login_failed: () => {},
            _write: async (data) => { writtenData = data; return {}; },
        });
        const strategy = auth.LocalStrategy();
        await new Promise((resolve) => {
            strategy._verify('legacy', 'mypassword', (err, user) => {
                assert.equal(err, null);
                assert.ok(user);
                resolve();
            });
        });
        assert.ok(writtenData, '_write should be called to migrate hash');
        assert.ok(writtenData.password.startsWith('$argon2'), 'migrated hash should be argon2id');
    });
});

// ─── Regression: btcom_v3 timeout bug ───
// Bug: 60_1000 evaluates to 601000ms (10 min), not 60000ms (1 min).
// Fix: use 60 * 1000 = 60000.
describe('Regression: btcom_v3 timeout value', () => {
    it('60 * 1000 equals 60000ms (correct)', () => {
        assert.equal(60 * 1000, 60000);
    });
    it('60_1000 (the bug) would be 601000ms, not 60000ms', () => {
         
        assert.equal(60_1000, 601000);
        assert.notEqual(60_1000, 60 * 1000);
    });
    it('btcom_v3.js source uses 60 * 1000', () => {
        const fs = require('fs');
        const src = fs.readFileSync(require('path').join(__dirname, '../../../services/btcom_v3.js'), 'utf8');
        assert.ok(src.includes('60 * 1000'), 'should use 60 * 1000');
        assert.ok(!src.includes('60_1000'), 'should not contain the typo 60_1000');
    });
});
