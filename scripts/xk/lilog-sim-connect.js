/**
 * Nối Lilog giả lập ↔ XECA Kho vận chạy ở máy: ghi Service Provider hai phía (scripts/lilog-sim.sh connect).
 * Hướng dẫn: docs/xeca/HUONG_DAN_TEST_INTEG_XECA.md
 *
 *   SA_CONFIG=lilog-sim node scripts/xk/lilog-sim-connect.js lilog --base-url <XECA> --username <u> --password <p> --token <t>
 *   SA_CONFIG=xeca-test node scripts/xk/lilog-sim-connect.js xeca --url <Lilog giả lập>/integ/xeca/<provider>/events --token <t>
 *
 *   lilog : provider của gói integ-xeca (id = setting integ.xeca.provider, mặc định 'xeca-khovan', class 'xeca-khovan'):
 *           baseUrl XECA, tài khoản XECA có role "XECA - Lilog BTCOM", webhookToken.
 *   xeca  : provider 'xeca-lilog-btcom' của XECA: mode http, url webhook của Lilog giả lập, token = webhookToken.
 *
 * Ghi qua model sys.service.provider (cấu hình được mã hoá bằng security.secret của chính hệ đó). Chỉ chạy trên
 * DB local *_test.
 */
const config = require('../../config');
const DB = require('../../core/db');
const Auth = require('../../core/auth');
const modulePath = require('../../core/lib/module-path');
const path = require('path');

const ADMIN = {username: 'admin', admin: true};

function args(argv){
    const out = {side: argv[0]};
    for (let i = 1; i < argv.length; i++){
        const m = /^--([a-z-]+)$/.exec(argv[i]);
        if (!m) throw new Error(`Tham số lạ: ${argv[i]}`);
        out[m[1]] = argv[++i];
    }
    return out;
}

async function boot(){
    const pg = config.database.pg;
    if (!['127.0.0.1', 'localhost', '::1'].includes(pg.host) || !/_test$/.test(pg.database || '')){
        throw new Error(`Từ chối: chỉ ghi vào DB local *_test (đang trỏ ${pg.host}/${pg.database})`);
    }
    const app = {config, getContext: () => ({user: ADMIN})};
    app.auth = new Auth(app, config.security);
    app.log = require('template-core/services/logger');
    app.log.init({path: 'console', rotate: false, level: 'warn'});
    app.logger = app.log.getLogger('app');
    app.db = new DB(app);
    await app.db.connect(config.database);
    const dir = modulePath.resolve('system');
    for (const file of require(dir).models || []) app.db.register(file, require(path.join(dir, 'models', file)));
    return app.db;
}

async function upsert(db, row){
    const SP = db.getModel('sys.service.provider', {user: ADMIN});
    const exist = (await db.pool.query('SELECT 1 FROM sys_service_provider WHERE id = $1', [row.id])).rowCount;
    // write() vừa mã hoá config vừa tự chọn thêm mới / cập nhật theo id (khoá không tự sinh).
    await SP.write(row);
    console.log(`  ok  ${config.database.pg.database}: Service Provider "${row.id}" (${exist ? 'cập nhật' : 'tạo mới'})`);
}

async function main(){
    const a = args(process.argv.slice(2));
    if (!a.token || a.token.length < 24) throw new Error('--token phải có ít nhất 24 ký tự');
    const db = await boot();
    if (a.side === 'lilog'){
        for (const k of ['base-url', 'username', 'password']) if (!a[k]) throw new Error(`Thiếu --${k}`);
        const setting = (await db.pool.query("SELECT _value FROM res_setting WHERE id = 'integ.xeca.provider'")).rows[0];
        const id = (setting && setting._value) || 'xeca-khovan';
        await upsert(db, {id, provider_class: 'xeca-khovan', name: 'XECA Kho vận (giả lập Lilog)',
            config: {baseUrl: a['base-url'].replace(/\/+$/, '') + '/', username: a.username, password: a.password,
                webhookToken: a.token, timeoutMs: 15000}});
        console.log(`PROVIDER_ID=${id}`);
    } else if (a.side === 'xeca'){
        if (!a.url) throw new Error('Thiếu --url');
        await upsert(db, {id: 'xeca-lilog-btcom', provider_class: 'xeca-lilog-btcom', name: 'XECA Kho vận → Lilog BTCOM',
            config: {mode: 'http', url: a.url, token: a.token, timeoutMs: 10000}});
    } else {
        throw new Error('Phía phải là lilog hoặc xeca');
    }
    await db.pool.end();
}

main().then(() => process.exit(0)).catch(e => { console.error('LỖI:', e.message); process.exit(1); });
