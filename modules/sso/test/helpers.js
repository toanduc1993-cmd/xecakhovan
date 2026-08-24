/**
 * Đồ giả dùng chung cho test module SSO. Cố ý KHÔNG chạm Redis/Postgres thật: test phải
 * chạy được trên máy trắng và trong CI, không phụ thuộc dịch vụ ngoài.
 */
const crypto = require('crypto');
const EventEmitter = require('events');

/** Secret đủ dài để qua assertSecret mà không dính nhánh cảnh báo. */
const TEST_SECRET = crypto.createHash('sha256').update('lilog-sso-test').digest('base64url');

/** Đúng độ dài secret đang dùng thật (21 ký tự) — để test nhánh cảnh báo. */
const SHORT_REAL_SECRET = 'Un8VRSXQpbK123TQ3GfaM';

/**
 * ioredis giả, đủ cho RedisAdapter: string, hash, list và multi().
 * TTL lưu dưới dạng số giây còn lại, không tự đếm lùi — test nào cần hết hạn thì gọi expireNow().
 */
class FakeRedis {
    constructor() {
        this.strings = new Map();
        this.hashes = new Map();
        this.lists = new Map();
        this.ttls = new Map();
    }

    async get(key) { return this.strings.has(key) ? this.strings.get(key) : null }
    async set(key, value) { this.strings.set(key, String(value)); return 'OK' }
    async expire(key, seconds) { this.ttls.set(key, seconds); return 1 }
    async ttl(key) { return this.ttls.has(key) ? this.ttls.get(key) : -1 }

    async del(...keys) {
        let n = 0;
        for (const k of keys.flat()) {
            if (this.strings.delete(k) || this.hashes.delete(k) || this.lists.delete(k)) { n += 1 }
            this.ttls.delete(k);
        }
        return n;
    }

    async hgetall(key) { return this.hashes.has(key) ? { ...this.hashes.get(key) } : {} }
    async hmset(key, obj) {
        const h = this.hashes.get(key) || {};
        Object.assign(h, obj);
        this.hashes.set(key, h);
        return 'OK';
    }
    async hset(key, field, value) {
        const h = this.hashes.get(key) || {};
        h[field] = String(value);
        this.hashes.set(key, h);
        return 1;
    }

    async rpush(key, value) {
        const l = this.lists.get(key) || [];
        l.push(String(value));
        this.lists.set(key, l);
        return l.length;
    }
    async lrange(key, start, stop) {
        const l = this.lists.get(key) || [];
        return stop === -1 ? l.slice(start) : l.slice(start, stop + 1);
    }
    async lrem(key, count, value) {
        const l = this.lists.get(key) || [];
        const kept = l.filter((v) => v !== String(value));
        this.lists.set(key, kept);
        return l.length - kept.length;
    }

    /** Mô phỏng khoá hết hạn: xoá thẳng, đúng như Redis làm khi TTL về 0. */
    async expireNow(key) { await this.del(key) }

    multi() {
        const ops = [];
        const self = this;
        const chain = {};
        for (const m of ['set', 'expire', 'hmset', 'hset', 'rpush', 'del']) {
            chain[m] = (...args) => { ops.push([m, args]); return chain };
        }
        chain.exec = async () => {
            const out = [];
            for (const [m, args] of ops) { out.push([null, await self[m](...args)]) }
            return out;
        };
        return chain;
    }
}

/**
 * Pub/sub giả, bám đúng ngữ nghĩa của core/db/index.js: publish() gửi chuỗi, còn phía nhận
 * JSON.parse rồi emit theo tên kênh (parse hỏng thì emit nguyên chuỗi). Tiến trình phát cũng
 * nhận lại thông điệp của chính nó — Redis pub/sub là vậy, và đó chính là lý do provider phải
 * lọc theo origin.
 */
class FakeBus extends EventEmitter {
    constructor() {
        super();
        this.setMaxListeners(50);
        this.channels = new Set();
        this.published = [];
        // core dựng riêng một kết nối cho subscribe; provider.listen() dùng nó để biết có
        // Redis hay không.
        this.sub = {};
    }

    subscribe(name) { this.channels.add(name); return Promise.resolve(1) }
    unsubscribe(name) { this.channels.delete(name); return Promise.resolve(1) }

    publish(channel, message) {
        this.published.push({ channel, message });
        if (!this.channels.has(channel)) { return Promise.resolve(0) }
        let payload;
        try { payload = JSON.parse(message) } catch (e) { payload = message }
        this.emit(channel, payload);
        return Promise.resolve(1);
    }
}

/** Logger giả, giữ lại log để test khẳng định có ghi nhận đúng chỗ. */
function fakeLogger() {
    const entries = [];
    const push = (level) => (obj, msg) => entries.push({ level, obj, msg });
    return { entries, info: push('info'), warn: push('warn'), error: push('error'), debug: push('debug') };
}

/**
 * App giả: chỉ có những gì module sso thật sự chạm tới.
 * users: mảng bản ghi account. roles: map userId -> [{role_id_name}].
 */
function fakeApp({ secret = TEST_SECRET, users = [], roles = {}, clients = [], permissionKey = {}, granted = {} } = {}) {
    const logger = fakeLogger();
    const redis = new FakeRedis();
    const bus = new FakeBus();

    return {
        logger,
        config: {
            app_name: 'lilog test',
            security: { secret, sso_key_version: 1 },
            sso: { issuer: 'https://example.test/sso/oidc', trust_proxy: false },
        },
        auth: {
            permissionKey,
            async get_permission_dict(userId) {
                const set = new Set(granted[userId] || []);
                return { get: (idx) => set.has(idx) };
            },
        },
        db: Object.assign(bus, {
            redis,
            getModel(name) {
                if (name === 'user') {
                    return {
                        first: async (domains) => {
                            const bySub = domains.find((d) => d[0] === 'sso_sub');
                            const wantActive = domains.find((d) => d[0] === 'active');
                            return users.find((u) => u.sso_sub === (bySub && bySub[2])
                                && (!wantActive || u.active === wantActive[2])) || undefined;
                        },
                        get_roles: async (id) => roles[id] || [],
                    };
                }
                if (name === 'sso.client') {
                    return {
                        search: async () => clients,
                        get_redirect_uris: async (id) => {
                            const c = clients.find((x) => x.id === id);
                            return (c && c._redirect_uris) || [];
                        },
                    };
                }
                throw new Error('model không mong đợi: ' + name);
            },
        }),
    };
}

module.exports = { FakeRedis, FakeBus, fakeApp, fakeLogger, TEST_SECRET, SHORT_REAL_SECRET };
