const crypto = require('crypto');
const {Model, DATATYPES} = require('template-core').models;
const {withSchema} = require('../lib/schema');
const auth = require('../auth');
const {KvError, CODES} = require('../lib/errors');
const required = true;

const PLATFORMS = ['android', 'ios', 'web'];

/**
 * kv.device — token FCM của thiết bị theo tài khoản (SPEC §6.1). App gọi register/unregister cho tài khoản
 * đang đăng nhập; luôn gắn với this.user — không nhận username từ client.
 */
class KvDevice extends Model {
    constructor(db){
        super('kv_device', {
            id: {pk: true, datatype: 'UUID', label: 'ID'},
            username: {datatype: 'VARCHAR(100)', required, label: 'Tài khoản'},
            party_id: {datatype: DATATYPES.INTEGER, label: 'Party', relationship: {model: 'res.party'}},
            token: {datatype: 'VARCHAR(512)', required, label: 'FCM token'},
            platform: {datatype: 'VARCHAR(20)', label: 'Nền tảng'},
            app_version: {datatype: 'VARCHAR(30)', label: 'Phiên bản app'},
            last_seen_at: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Lần cuối'},
        }, db);
    }

    permissions(){
        return {read: auth.MANAGE.id, register: auth.VIEW.id, unregister: auth.VIEW.id};
    }

    async write(){
        throw new KvError(CODES.VALIDATION, 'kv.device chỉ ghi qua register/unregister');
    }

    _check(token){
        if (!this.user || !this.user.username) throw new KvError(CODES.FORBIDDEN_ROLE, 'Chưa đăng nhập');
        if (typeof token !== 'string' || token.length < 20 || token.length > 512){
            throw new KvError(CODES.VALIDATION, 'FCM token không hợp lệ');
        }
    }

    /** Ghi / làm mới token cho tài khoản đang gọi. */
    async register(token, platform, appVersion){
        this._check(token);
        const p = PLATFORMS.includes(platform) ? platform : null;
        const v = typeof appVersion === 'string' ? appVersion.slice(0, 30) : null;
        await this.pool.query(
            `INSERT INTO kv_device (id, username, party_id, token, platform, app_version, last_seen_at, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, NOW(), NOW(), NOW())
             ON CONFLICT (token, username) DO UPDATE SET party_id = $3, platform = $5, app_version = $6,
                last_seen_at = NOW(), updated_at = NOW()`,
            [crypto.randomUUID(), this.user.username, this.user.party_id || null, token, p, v]);
        return {ok: true};
    }

    /** Gỡ token khỏi tài khoản đang gọi (đăng xuất / gỡ tài khoản trên máy). */
    async unregister(token){
        this._check(token);
        const rs = await this.pool.query('DELETE FROM kv_device WHERE token = $1 AND username = $2', [token, this.user.username]);
        return {removed: rs.rowCount};
    }
}

module.exports = withSchema(KvDevice);
