/**
 * Gửi thử thông báo đẩy tới các máy đã đăng ký của 1 tài khoản, qua Service Provider xeca-fcm (SPEC §6.1).
 * Không đổi trạng thái yêu cầu nào; không xoá token (chỉ báo token hỏng).
 *
 *   node scripts/xk/test-push.js <username> [request_id]
 *
 * Có request_id: bấm thông báo mở đúng yêu cầu đó trên app. Không có: chỉ hiện thông báo.
 */
const config = require('../../config');
const DB = require('../../core/db');
const Auth = require('../../core/auth');
const XecaFcmProvider = require('../../modules/xeca-khovan/providers/fcm');

/** Khởi tạo tối thiểu như scripts/setup.js (không chạy web/worker). */
async function boot(){
    const app = {config, getContext: () => ({user: {username: 'script', admin: true}})};
    app.auth = new Auth(app, config.security);
    app.log = require('template-core/services/logger');
    app.log.init({path: 'console', rotate: false, level: 'warn'});
    app.logger = app.log.getLogger('app');
    app.db = new DB(app);
    await app.db.connect(config.database);
    app.db.register('sys.service.provider', require('../../modules/system/models/sys.service.provider'));
    return app;
}

async function main(){
    const [username, requestId] = process.argv.slice(2);
    if (!username){
        console.error('Dùng: node scripts/xk/test-push.js <username> [request_id]');
        process.exit(2);
    }
    // In từng bước để biết treo ở đâu (DB / FCM); tự thoát nếu quá lâu.
    setTimeout(() => { console.error('Lỗi: quá 60s chưa xong — xem bước cuối cùng in ra ở trên'); process.exit(1); }, 60000).unref();
    console.log('1/3 Kết nối DB, Redis…');
    const app = await boot();
    const db = app.db;
    const q = async (sql, params) => (await db.pool.query(sql, params)).rows;
    try {
        const devices = await q('SELECT token, platform, app_version, last_seen_at FROM kv_device WHERE username = $1', [username]);
        if (!devices.length){
            console.error(`${username} chưa có máy nào đăng ký — đăng nhập app (build có FIREBASE_*) rồi thử lại`);
            process.exitCode = 1;
            return;
        }
        console.log(`2/3 Đọc provider xeca-fcm (${devices.length} máy của ${username})…`);
        const sp = (await q("SELECT config FROM sys_service_provider WHERE id = 'xeca-fcm'"))[0];
        if (!sp) throw new Error('Chưa có Service Provider xeca-fcm');
        const cfg = JSON.parse(db.getModel('sys.service.provider').decipher(sp.config));
        const provider = new XecaFcmProvider(Object.assign({}, cfg, {logger: app.logger}));
        const req = requestId ? (await q('SELECT id, code FROM kv_request WHERE id = $1', [requestId]))[0] : null;
        console.log(`3/3 Gửi FCM (mode=${cfg.mode})…`);
        const res = await provider.send(devices.map(d => d.token), {
            title: req ? `XECA · ${req.code}` : 'XECA · Thử thông báo',
            body: req ? 'Thử thông báo — bấm để mở yêu cầu' : `Thông báo thử cho ${username}`,
            data: req ? {type: 'kv_request', request_id: req.id, code: req.code, username} : {type: 'test', username},
        });
        console.log(`Máy: ${devices.map(d => `${d.platform || '?'} ${d.app_version || ''}`.trim()).join(', ')}`);
        console.log(`mode=${res.mode} gửi được=${res.sent} lỗi=${res.failed}` +
            (res.invalid.length ? ` token hỏng=${res.invalid.length} (sẽ tự xoá ở lần gửi thật)` : ''));
        if ((res.errors || []).length) console.log(`Mã lỗi FCM: ${res.errors.join(', ')}`);
        if (res.mode === 'log') console.log('Provider đang mode=log — đổi sang "fcm" để gửi thật');
    } finally {
        await db.pool.end();
        if (db.redis) db.redis.disconnect();
    }
}

main().then(() => process.exit(process.exitCode || 0)).catch(e => {
    console.error('Lỗi:', e.message);
    process.exit(1);
});
