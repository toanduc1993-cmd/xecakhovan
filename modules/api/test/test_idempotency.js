const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { idempotency, bodyFingerprint, KEY_RE } = require('../idempotency');

function makeRedis() {
    const store = new Map();
    return {
        store,
        get: async (k) => store.has(k) ? store.get(k) : null,
        set: async (k, v) => { store.set(k, v); return 'OK'; },
    };
}

function makeRes() {
    const headers = {};
    const state = { statusCode: 200, body: null, ended: false };
    const res = {
        statusCode: 200,
        setHeader: (k, v) => { headers[k] = v; },
        status(code) { this.statusCode = code; state.statusCode = code; return this; },
        json(body) { state.body = body; state.ended = true; return this; },
        headers,
        _state: state,
    };
    return res;
}

function runMiddleware(mw, req, res) {
    return new Promise((resolve, reject) => {
        let nextCalled = false;
        const result = mw(req, res, () => { nextCalled = true; resolve({ nextCalled }); });
        if (result && typeof result.then === 'function') {
            result.then(() => { if (!nextCalled) resolve({ nextCalled }); }).catch(reject);
        } else {
            // sync next already or will be called async
            setImmediate(() => { if (!nextCalled || res._state.ended) resolve({ nextCalled }); });
        }
    });
}

describe('Idempotency-Key validation', () => {
    it('KEY_RE accepts 8-128 char keys with allowed charset', () => {
        assert.ok(KEY_RE.test('abc12345'));
        assert.ok(KEY_RE.test('ab.cd_ef:12-34'));
        assert.ok(KEY_RE.test('A'.repeat(128)));
    });

    it('KEY_RE rejects short, long, or invalid-char keys', () => {
        assert.ok(!KEY_RE.test('short'));
        assert.ok(!KEY_RE.test('A'.repeat(129)));
        assert.ok(!KEY_RE.test('has space'));
        assert.ok(!KEY_RE.test('has/slash'));
    });

    it('bodyFingerprint is stable across same input', () => {
        const a = bodyFingerprint({ model: 'x', method: 'search' });
        const b = bodyFingerprint({ model: 'x', method: 'search' });
        assert.equal(a, b);
    });

    it('bodyFingerprint differs across different input', () => {
        const a = bodyFingerprint({ model: 'x', method: 'search' });
        const b = bodyFingerprint({ model: 'x', method: 'write' });
        assert.notEqual(a, b);
    });
});

describe('idempotency middleware — passthrough cases', () => {
    it('no header → next() without redis access', async () => {
        const redis = makeRedis();
        const req = { headers: {}, body: {}, db: { redis }, id: 'r1' };
        const res = makeRes();
        const { nextCalled } = await runMiddleware(idempotency(), req, res);
        assert.equal(nextCalled, true);
        assert.equal(redis.store.size, 0);
    });

    it('no redis on req.db → next() without enforcement (best-effort)', async () => {
        const req = { headers: { 'idempotency-key': 'abcd1234' }, body: {}, db: {}, id: 'r1' };
        const res = makeRes();
        const { nextCalled } = await runMiddleware(idempotency(), req, res);
        assert.equal(nextCalled, true);
    });
});

describe('idempotency middleware — validation', () => {
    it('rejects malformed key with 400 INVALID_IDEMPOTENCY_KEY', async () => {
        const redis = makeRedis();
        const req = { headers: { 'idempotency-key': 'too short' }, body: {}, db: { redis }, id: 'r1' };
        const res = makeRes();
        await runMiddleware(idempotency(), req, res);
        assert.equal(res._state.statusCode, 400);
        assert.equal(res._state.body.error.code, 'INVALID_IDEMPOTENCY_KEY');
        assert.equal(res._state.body.error.request_id, 'r1');
    });
});

describe('idempotency middleware — caching behavior', () => {
    it('first request runs through and caches successful response', async () => {
        const redis = makeRedis();
        const req = { headers: { 'idempotency-key': 'abcd1234' }, body: { x: 1 }, db: { redis }, user: { id: 7 }, id: 'r1' };
        const res = makeRes();
        const { nextCalled } = await runMiddleware(idempotency({ scope: 'execute' }), req, res);
        assert.equal(nextCalled, true);
        // simulate handler writing success
        res.json({ data: { ok: true }, error: null, meta: {} });
        // wait a tick for cache set (the set is not awaited)
        await new Promise(r => setImmediate(r));
        assert.equal(redis.store.size, 1);
        const cached = JSON.parse([...redis.store.values()][0]);
        assert.equal(cached.status, 200);
        assert.deepEqual(cached.body.data, { ok: true });
    });

    it('second request with same key + same body replays cached response', async () => {
        const redis = makeRedis();
        // seed cache
        const fp = bodyFingerprint({ x: 1 });
        redis.store.set('idem:execute:7:abcd1234', JSON.stringify({
            fingerprint: fp, status: 200, body: { data: { ok: true }, error: null, meta: {} },
        }));
        const req = { headers: { 'idempotency-key': 'abcd1234' }, body: { x: 1 }, db: { redis }, user: { id: 7 }, id: 'r2' };
        const res = makeRes();
        await runMiddleware(idempotency({ scope: 'execute' }), req, res);
        assert.equal(res._state.statusCode, 200);
        assert.equal(res._state.body.data.ok, true);
        assert.equal(res.headers['Idempotent-Replay'], 'true');
    });

    it('second request with same key + different body returns 409', async () => {
        const redis = makeRedis();
        const fp = bodyFingerprint({ x: 1 });
        redis.store.set('idem:execute:7:abcd1234', JSON.stringify({
            fingerprint: fp, status: 200, body: { data: 'ok' },
        }));
        const req = { headers: { 'idempotency-key': 'abcd1234' }, body: { x: 2 }, db: { redis }, user: { id: 7 }, id: 'r3' };
        const res = makeRes();
        await runMiddleware(idempotency({ scope: 'execute' }), req, res);
        assert.equal(res._state.statusCode, 409);
        assert.equal(res._state.body.error.code, 'IDEMPOTENCY_KEY_MISMATCH');
    });

    it('does not cache failed (5xx) responses', async () => {
        const redis = makeRedis();
        const req = { headers: { 'idempotency-key': 'abcd1234' }, body: {}, db: { redis }, user: { id: 7 }, id: 'r4' };
        const res = makeRes();
        await runMiddleware(idempotency({ scope: 'execute' }), req, res);
        // simulate handler setting 500 and json
        res.status(500).json({ data: null, error: { code: 'BOOM' } });
        await new Promise(r => setImmediate(r));
        assert.equal(redis.store.size, 0);
    });

    it('scopes cache key by user → same key under different users is isolated', async () => {
        const redis = makeRedis();
        const req1 = { headers: { 'idempotency-key': 'abcd1234' }, body: {}, db: { redis }, user: { id: 1 }, id: 'r1' };
        const res1 = makeRes();
        await runMiddleware(idempotency({ scope: 'execute' }), req1, res1);
        res1.json({ data: 'u1' });
        await new Promise(r => setImmediate(r));

        const req2 = { headers: { 'idempotency-key': 'abcd1234' }, body: {}, db: { redis }, user: { id: 2 }, id: 'r2' };
        const res2 = makeRes();
        const { nextCalled } = await runMiddleware(idempotency({ scope: 'execute' }), req2, res2);
        // user 2 has no cache → next() should run
        assert.equal(nextCalled, true);
        assert.equal(redis.store.size, 1); // only u1 cached so far
    });
});
