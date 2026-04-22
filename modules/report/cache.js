const crypto = require('node:crypto');
const moment = require('moment');

const KEY_PREFIX = 'rpcache:v1';
const EPOCH_PREFIX = 'rpcache:v1:epoch';
const LOCK_PREFIX = 'rpcache:lock';

const DEFAULT_TIERS = {
    live:       { ttl: 1800,    soft_ttl: 300   },
    closing:    { ttl: 7200,    soft_ttl: 900   },
    ytd:        { ttl: 43200,   soft_ttl: 1800  },
    prior_year: { ttl: 259200,  soft_ttl: 3600  },
    archival:   { ttl: 2592000, soft_ttl: 21600 }
};

function getConfig(app) {
    const raw = (app && app.config && app.config.report_cache) || {};
    return {
        disabled: raw.disabled === true,
        timezone: raw.timezone || 'Asia/Ho_Chi_Minh',
        tiers: Object.assign({}, DEFAULT_TIERS, raw.tiers || {}),
        overrides: raw.overrides || {},
        skip_models: raw.skip_models || [],
        single_flight_ttl_ms: raw.single_flight_ttl_ms || 10000,
    };
}

function isCacheEnabledServer(app) {
    return !getConfig(app).disabled;
}

function sortKeys(v) {
    if (Array.isArray(v)) return v.map(sortKeys);
    if (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) {
        const out = {};
        Object.keys(v).sort().forEach(k => { out[k] = sortKeys(v[k]); });
        return out;
    }
    return v;
}

function canonicalize(obj) {
    return JSON.stringify(sortKeys(obj));
}

function sha1(s) {
    return crypto.createHash('sha1').update(String(s)).digest('hex');
}

function resolveTier(dates_end, cfg) {
    const tiers = cfg.tiers;
    const now = moment();
    if (!dates_end) return Object.assign({ tier: 'live' }, tiers.live);
    const end = moment(dates_end);
    if (!end.isValid()) return Object.assign({ tier: 'live' }, tiers.live);
    if (end.isSameOrAfter(now.clone().startOf('month')))
        return Object.assign({ tier: 'live' }, tiers.live);
    if (end.isSameOrAfter(now.clone().subtract(1, 'month').startOf('month')))
        return Object.assign({ tier: 'closing' }, tiers.closing);
    if (end.isSameOrAfter(now.clone().startOf('year')))
        return Object.assign({ tier: 'ytd' }, tiers.ytd);
    if (end.isSameOrAfter(now.clone().subtract(1, 'year').startOf('year')))
        return Object.assign({ tier: 'prior_year' }, tiers.prior_year);
    return Object.assign({ tier: 'archival' }, tiers.archival);
}

function computeTTL(options, report, cfg) {
    const policy = report && report.meta && report.meta.cache_policy;
    if (policy && policy.disable === true) {
        return { disable: true, tier: 'disabled' };
    }
    if (policy && typeof policy.ttl === 'number') {
        return {
            tier: policy.mode || 'override',
            ttl: policy.ttl,
            soft_ttl: policy.soft_ttl || Math.max(60, Math.floor(policy.ttl / 10))
        };
    }
    if (report && report.id && cfg.overrides && cfg.overrides[report.id]) {
        const o = cfg.overrides[report.id];
        return {
            tier: 'config_override',
            ttl: o.ttl,
            soft_ttl: o.soft_ttl || Math.max(60, Math.floor(o.ttl / 10))
        };
    }
    return resolveTier(options && options.dates_end, cfg);
}

async function getModelEpoch(redis, model) {
    if (!redis || !model) return 0;
    try {
        const v = await redis.get(`${EPOCH_PREFIX}:${model}`);
        return parseInt(v, 10) || 0;
    } catch (e) {
        return 0;
    }
}

async function bumpModelEpoch(redis, model) {
    if (!redis || !model) return;
    try {
        await redis.incr(`${EPOCH_PREFIX}:${model}`);
    } catch (e) { /* best-effort */ }
}

function buildCacheKey({ report, data, user, epoch, script }) {
    const roles = (user && user.roles) || [];
    const roleIds = roles
        .map(r => (r && (r.id || r)) )
        .filter(v => v !== undefined && v !== null)
        .map(String)
        .sort();
    const user_ctx = {
        id: user && user.id,
        r: sha1(roleIds.join(','))
    };
    const keyPayload = {
        domains: data.domains,
        options: data.options,
        user_ctx,
        page: data.page,
        perpage: data.perpage,
        fetchall: !!data.fetchall,
        script_hash: sha1(script || ''),
        report_updated_at: report && report.updated_at ? String(report.updated_at) : ''
    };
    const reportId = (report && report.id) || 'adhoc';
    return `${KEY_PREFIX}:${reportId}:e${epoch}:${sha1(canonicalize(keyPayload))}`;
}

const _inflightRevalidate = new Set();

/**
 * withCache — GET → (hit fresh | hit stale + fire-and-forget revalidate | miss → single-flight producer → SETEX).
 * All Redis ops are best-effort: failures fall back to producer to keep the request serviceable.
 */
async function withCache(db, key, tierCfg, producer, opts) {
    opts = opts || {};
    const { ttl, soft_ttl } = tierCfg;
    const forceRefresh = !!opts.forceRefresh;
    const singleFlightTtlMs = opts.singleFlightTtlMs || 10000;
    const logger = opts.logger || null;
    const redis = db && db.redis;

    const nowISO = () => new Date().toISOString();
    const expiresAt = (cachedAt) =>
        new Date(new Date(cachedAt).getTime() + ttl * 1000).toISOString();

    async function setCache(payload) {
        if (!redis) return;
        try {
            await redis.set(
                key,
                JSON.stringify({ payload, cached_at: nowISO(), ttl, soft_ttl }),
                'EX', ttl
            );
        } catch (e) {
            if (logger) logger.warn({ err: e.message, key }, 'rpcache set failed');
        }
    }

    async function readCache() {
        if (!redis) return null;
        try {
            const raw = await redis.get(key);
            if (!raw) return null;
            return JSON.parse(raw);
        } catch (e) {
            if (logger) logger.warn({ err: e.message, key }, 'rpcache get failed');
            return null;
        }
    }

    function revalidateInBackground() {
        if (_inflightRevalidate.has(key)) return;
        _inflightRevalidate.add(key);
        Promise.resolve()
            .then(() => producer())
            .then(fresh => setCache(fresh))
            .catch(e => {
                if (logger) logger.warn({ err: e.message, key }, 'rpcache revalidate failed');
            })
            .finally(() => _inflightRevalidate.delete(key));
    }

    if (!forceRefresh) {
        const env = await readCache();
        if (env) {
            const age = Math.max(0, Math.floor((Date.now() - new Date(env.cached_at).getTime()) / 1000));
            const envSoft = env.soft_ttl || soft_ttl;
            const envTtl = env.ttl || ttl;
            if (age < envSoft) {
                return {
                    payload: env.payload,
                    cacheMeta: {
                        hit: true, fresh: true,
                        cached_at: env.cached_at,
                        age_seconds: age,
                        expires_at: expiresAt(env.cached_at)
                    }
                };
            }
            if (age < envTtl) {
                revalidateInBackground();
                return {
                    payload: env.payload,
                    cacheMeta: {
                        hit: true, fresh: false, revalidating: true,
                        cached_at: env.cached_at,
                        age_seconds: age,
                        expires_at: expiresAt(env.cached_at)
                    }
                };
            }
        }
    }

    // Miss (or forceRefresh): single-flight via RedLock. Fallback to producer on lock failure.
    let lock = null;
    if (db && db.locker) {
        try {
            lock = await db.locker.lock(`${LOCK_PREFIX}:${key}`, singleFlightTtlMs);
        } catch (e) {
            if (logger) logger.warn({ err: e.message, key }, 'rpcache lock failed — proceeding unprotected');
        }
    }

    try {
        // Re-check inside lock in case a concurrent request populated cache.
        if (!forceRefresh && lock) {
            const env = await readCache();
            if (env) {
                const age = Math.max(0, Math.floor((Date.now() - new Date(env.cached_at).getTime()) / 1000));
                if (age < (env.soft_ttl || soft_ttl)) {
                    return {
                        payload: env.payload,
                        cacheMeta: {
                            hit: true, fresh: true,
                            cached_at: env.cached_at,
                            age_seconds: age,
                            expires_at: expiresAt(env.cached_at)
                        }
                    };
                }
            }
        }
        const payload = await producer();
        await setCache(payload);
        const cachedAt = nowISO();
        return {
            payload,
            cacheMeta: {
                hit: false,
                cached_at: cachedAt,
                expires_at: expiresAt(cachedAt),
                force_refresh: forceRefresh || undefined
            }
        };
    } finally {
        if (lock) {
            try { await lock.unlock(); } catch (_) { /* ignore */ }
        }
    }
}

function attachCacheMeta(payload, cacheMeta) {
    if (!payload || typeof payload !== 'object') return payload;
    if (payload.meta && typeof payload.meta === 'object') {
        payload.meta.cache = cacheMeta;
    } else {
        payload.cache = cacheMeta;
    }
    return payload;
}

function bypassMeta(reason) {
    return { hit: false, bypass: true, reason };
}

module.exports = {
    KEY_PREFIX,
    EPOCH_PREFIX,
    LOCK_PREFIX,
    DEFAULT_TIERS,
    getConfig,
    isCacheEnabledServer,
    canonicalize,
    sha1,
    resolveTier,
    computeTTL,
    getModelEpoch,
    bumpModelEpoch,
    buildCacheKey,
    withCache,
    attachCacheMeta,
    bypassMeta,
};
