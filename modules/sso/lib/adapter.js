/**
 * Storage adapter cho oidc-provider — Redis (ioredis, dùng chung client với app: db.redis).
 *
 * Vì sao Redis chứ không adapter mặc định: adapter mặc định của oidc-provider là in-memory,
 * mất sạch khi restart và KHÔNG chạy được nhiều instance (mỗi instance một kho artifact
 * riêng → user login ở instance A, callback rơi vào instance B là hỏng).
 *
 * Vì sao Redis chứ không Postgres: mọi artifact ở đây đều có TTL và đều là rác sau khi hết
 * hạn. Redis hết hạn tự xoá; Postgres thì phải tự dọn, thêm một job phải trông.
 *
 * `Client` KHÔNG đi qua adapter này — nạp tĩnh từ bảng sso_client lúc boot (lib/clients.js).
 */
const PREFIX = 'sso:';

// Artifact gắn với một grant → phải thu hồi được theo grantId khi revoke quyền.
const GRANTABLE = new Set([
    'AccessToken',
    'AuthorizationCode',
    'RefreshToken',
    'DeviceCode',
    'BackchannelAuthenticationRequest',
]);

// Artifact dùng-một-lần: consume() đánh dấu đã tiêu thay vì xoá, để oidc-provider phát hiện
// replay (dùng lại authorization code lần 2) và thu hồi cả cây token đã phát từ nó.
const CONSUMABLE = new Set([
    'AuthorizationCode',
    'RefreshToken',
    'DeviceCode',
    'BackchannelAuthenticationRequest',
]);

let redis = null;

/** Gọi một lần lúc boot module. Dùng chung client với phần còn lại của app. */
function setClient(client) {
    if (!client) { throw new Error('SSO adapter: thiếu redis client (db.redis chưa khởi tạo?)'); }
    redis = client;
}

function assertClient() {
    if (!redis) { throw new Error('SSO adapter: chưa gọi setClient()'); }
    return redis;
}

function grantKeyFor(id) { return `${PREFIX}grant:${id}`; }
// Chỉ mục phiên theo tài khoản. oidc-provider không cần nó, nhưng lilog thì cần: khi user
// đăng xuất khỏi web, phải tìm được MỌI phiên SSO của họ để bắn back-channel logout tới các
// RP rồi huỷ phiên. Không có chỉ mục này thì chỉ còn cách quét toàn bộ key Redis.
function accountKeyFor(accountId) { return `${PREFIX}account:${accountId}`; }
function userCodeKeyFor(userCode) { return `${PREFIX}userCode:${userCode}`; }
function uidKeyFor(uid) { return `${PREFIX}uid:${uid}`; }

class RedisAdapter {
    constructor(name) {
        this.name = name;
        this.consumable = CONSUMABLE.has(name);
        this.grantable = GRANTABLE.has(name);
    }

    key(id) { return `${PREFIX}${this.name}:${id}`; }

    async upsert(id, payload, expiresIn) {
        const client = assertClient();
        const key = this.key(id);
        const multi = client.multi();

        // Consumable lưu dạng hash để consume() ghi thêm field `consumed` mà không phải
        // đọc–sửa–ghi (tránh race giữa 2 request cùng đổi một code).
        if (this.consumable) {
            multi.hmset(key, { payload: JSON.stringify(payload) });
        } else {
            multi.set(key, JSON.stringify(payload));
        }

        if (expiresIn) { multi.expire(key, expiresIn); }

        if (this.grantable && payload.grantId) {
            const gKey = grantKeyFor(payload.grantId);
            multi.rpush(gKey, key);
            // TTL của danh sách grant phải >= TTL dài nhất trong danh sách, nếu không danh sách
            // bay trước token và revokeByGrantId() bỏ sót. Chỉ nới ra, không rút ngắn.
            const ttl = await client.ttl(gKey);
            if (expiresIn && expiresIn > ttl) { multi.expire(gKey, expiresIn); }
        }

        if (payload.userCode) {
            multi.set(userCodeKeyFor(payload.userCode), id);
            if (expiresIn) { multi.expire(userCodeKeyFor(payload.userCode), expiresIn); }
        }

        if (payload.uid) {
            multi.set(uidKeyFor(payload.uid), id);
            if (expiresIn) { multi.expire(uidKeyFor(payload.uid), expiresIn); }
        }

        if (this.name === 'Session' && payload.accountId) {
            const aKey = accountKeyFor(payload.accountId);
            // Session được upsert lại nhiều lần trong đời (mỗi lần thêm authorization), nên
            // danh sách có thể lặp id — bên đọc tự khử trùng, rẻ hơn LREM mỗi lần ghi.
            multi.rpush(aKey, id);
            const ttl = await client.ttl(aKey);
            if (expiresIn && expiresIn > ttl) { multi.expire(aKey, expiresIn); }
        }

        await multi.exec();
    }

    async find(id) {
        const client = assertClient();
        const key = this.key(id);
        const data = this.consumable ? await client.hgetall(key) : await client.get(key);

        if (!data) { return undefined; }
        if (typeof data === 'string') { return JSON.parse(data); }
        if (!Object.keys(data).length) { return undefined; }

        const { payload, ...rest } = data;
        return Object.assign({}, rest, JSON.parse(payload), {
            // Redis trả hash toàn string; oidc-provider mong consumed là số (epoch seconds).
            consumed: rest.consumed ? Number(rest.consumed) : undefined,
        });
    }

    async findByUserCode(userCode) {
        const id = await assertClient().get(userCodeKeyFor(userCode));
        return id ? this.find(id) : undefined;
    }

    async findByUid(uid) {
        const id = await assertClient().get(uidKeyFor(uid));
        return id ? this.find(id) : undefined;
    }

    async destroy(id) {
        const client = assertClient();
        // Dọn luôn chỉ mục theo tài khoản, nếu không danh sách phình dần bằng id đã chết
        // cho tới khi hết TTL.
        if (this.name === 'Session') {
            const payload = await this.find(id);
            if (payload && payload.accountId) {
                await client.lrem(accountKeyFor(payload.accountId), 0, id);
            }
        }
        await client.del(this.key(id));
    }

    /** Id mọi phiên SSO còn sống của một tài khoản (đã khử trùng). */
    static async sessionIdsForAccount(accountId) {
        const ids = await assertClient().lrange(accountKeyFor(accountId), 0, -1);
        return [...new Set(ids)];
    }

    async revokeByGrantId(grantId) {
        const client = assertClient();
        const gKey = grantKeyFor(grantId);
        const keys = await client.lrange(gKey, 0, -1);
        if (keys.length) { await client.del(...keys); }
        await client.del(gKey);
    }

    async consume(id) {
        // Đánh dấu, KHÔNG xoá: oidc-provider cần thấy bản ghi đã consumed để phát hiện replay.
        await assertClient().hset(this.key(id), 'consumed', Math.floor(Date.now() / 1000));
    }
}

module.exports = { RedisAdapter, setClient, PREFIX, GRANTABLE, CONSUMABLE, accountKeyFor };
