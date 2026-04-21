const { createHash } = require('node:crypto');
const { fail } = require('template-core/lib/response');

const KEY_RE = /^[A-Za-z0-9_.:-]{8,128}$/;
const TTL_SECONDS = 24 * 60 * 60;

function bodyFingerprint(body) {
    try {
        return createHash('sha256').update(JSON.stringify(body || {})).digest('hex');
    } catch (e) {
        return 'unhashable';
    }
}

/**
 * Idempotency-Key middleware — short-circuits retries of the same client-supplied key.
 *
 * Requires Redis (via req.db.redis). Without Redis, passes through without guarantees.
 * Clients opt in by sending header; absence = no idempotency enforcement.
 *
 * On a key hit with matching body fingerprint → replays cached response.
 * On a key hit with different body fingerprint → 409 (key reuse with different payload).
 *
 * SCOPE: pass distinct `scope` per API version. v1 and v2 cache different response shapes under
 *   the same Idempotency-Key — using one shared scope would replay the wrong shape across versions.
 *
 * MIDDLEWARE ORDER: register BEFORE any response-shape adapter (e.g. v1Adapter). On LIFO unwrap
 *   the adapter transforms the body first, then this middleware caches the final (shape-correct)
 *   body. See v1_adapter.js.
 */
function idempotency(options = {}) {
    const scope = options.scope || 'api';
    return async function (req, res, next) {
        const key = req.headers['idempotency-key'];
        if (!key) return next();
        if (typeof key !== 'string' || !KEY_RE.test(key)) {
            return res.status(400).json(fail('INVALID_IDEMPOTENCY_KEY',
                'Idempotency-Key must be 8-128 chars [A-Za-z0-9_.:-]',
                {request_id: req.id}));
        }
        const redis = req.db && req.db.redis;
        const log = req.core && req.core.logger;
        if (!redis) {
            if (log) log.warn({request_id: req.id, scope}, 'idempotency skipped: redis not available');
            return next();
        }

        const redisKey = `idem:${scope}:${req.user ? req.user.id : 'anon'}:${key}`;
        const fingerprint = bodyFingerprint(req.body);

        const cached = await redis.get(redisKey).catch(e => {
            if (log) log.warn({err: e.message, request_id: req.id, scope}, 'idempotency redis GET failed');
            return null;
        });
        if (cached) {
            let parsed;
            try { parsed = JSON.parse(cached); } catch (e) { parsed = null; }
            if (parsed && parsed.fingerprint === fingerprint) {
                res.setHeader('Idempotent-Replay', 'true');
                return res.status(parsed.status || 200).json(parsed.body);
            }
            return res.status(409).json(fail('IDEMPOTENCY_KEY_MISMATCH',
                'Idempotency-Key reused with a different request body',
                {request_id: req.id}));
        }

        // Guard against double-wrapping if another middleware already patched res.json for this request.
        if (res.json.__idem_wrapped) return next();
        const origJson = res.json.bind(res);
        const wrapped = function (body) {
            const status = res.statusCode || 200;
            if (status >= 200 && status < 300) {
                redis.set(redisKey, JSON.stringify({fingerprint, status, body}), 'EX', TTL_SECONDS).catch(e => {
                    if (log) log.warn({err: e.message, request_id: req.id, scope}, 'idempotency redis SET failed');
                });
            }
            return origJson(body);
        };
        wrapped.__idem_wrapped = true;
        res.json = wrapped;
        next();
    };
}

module.exports = { idempotency, bodyFingerprint, KEY_RE };
