/**
 * Vòng đời tài khoản (YCBS-01 §8.2, SPEC-ycbs01 §9.2): tự khoá tài khoản không đăng nhập 60 ngày; khoá thì huỷ ngay phiên API
 * (refresh token), gỡ thiết bị nhận thông báo đẩy. JWT còn hạn bị từ chối vì modules/api kiểm account.active.
 * Loại trừ: admin hệ thống và danh sách trong setting xeca-khovan.account.lock_exempt (vd tài khoản dịch vụ tích hợp).
 */
const LOCK_DAYS = 60;

async function revokeSessions(db, account){
    let revoked = 0;
    if (db.redis){
        let cursor = '0';
        do {
            const [next, keys] = await db.redis.scan(cursor, 'MATCH', `refresh_token:${account.id}:*`, 'COUNT', 200);
            cursor = next;
            if (keys.length) revoked += await db.redis.del(...keys);
        } while (cursor !== '0');
    }
    await db.pool.query('DELETE FROM kv_device WHERE username = $1', [account.username]);
    return revoked;
}

async function lockInactive(db, now = new Date()){
    const exempt = (await db.pool.query("SELECT _value FROM res_setting WHERE id = 'xeca-khovan.account.lock_exempt'")).rows[0];
    const names = String((exempt && exempt._value) || '').split(',').map(s => s.trim()).filter(s => s && s !== '-');
    const rs = await db.pool.query(
        `SELECT id, username FROM account WHERE active AND NOT COALESCE(admin, false) AND NOT (username = ANY($2::text[]))
           AND COALESCE(last_login, created_at) < $1::timestamptz - make_interval(days => ${LOCK_DAYS})`,
        [now.toISOString(), names]);
    const locked = [];
    for (const a of rs.rows){
        await db.pool.query('UPDATE account SET active = false, updated_at = NOW() WHERE id = $1 AND active', [a.id]);
        await revokeSessions(db, a);
        await db.log('system', `Tự khoá tài khoản không đăng nhập ${LOCK_DAYS} ngày`, 'account.lock', {id: a.id, username: a.username});
        locked.push(a.username);
    }
    return locked;
}

module.exports = {lockInactive, revokeSessions, LOCK_DAYS};
