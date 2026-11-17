/**
 * Tồn kho kho trung chuyển, tra từ Lilog (YCBS-01 §4.1, §11.3; D16 Lilog giữ sổ tồn): XECA không lưu sổ riêng, chỉ cache
 * tối đa 5 phút (Redis) để hiển thị và cảnh báo.
 */
const {getProvider, SETTING} = require('./providers');
const {KvError, CODES} = require('./errors');

const CACHE_S = 300;

async function hubStock(db, hubId, opts = {}){
    const hub = (await db.pool.query('SELECT id, code, name FROM kv_hub WHERE id = $1', [hubId])).rows[0];
    if (!hub) throw new KvError(CODES.NOT_FOUND);
    const key = `kv:stock:${hub.code}`;
    if (db.redis && !opts.refresh){
        const cached = await db.redis.get(key).catch(() => null);
        if (cached) return Object.assign(JSON.parse(cached), {cached: true});
    }
    const provider = opts.provider || await getProvider(db, SETTING.LILOG);
    if (!provider || typeof provider.stock !== 'function') throw new KvError(CODES.VALIDATION, 'Chưa cấu hình kết nối Lilog BTCOM');
    const lines = await provider.stock(hub.code);
    const out = {hub: {id: hub.id, code: hub.code, name: hub.name}, fetched_at: new Date().toISOString(), lines};
    if (db.redis) await db.redis.set(key, JSON.stringify(out), 'EX', CACHE_S).catch(() => {});
    return out;
}

module.exports = {hubStock};
