/**
 * Thiết lập nhóm Zalo vận hành trên một máy chủ XECA Kho vận (lab, chính thức, bản thử ở máy) — SPEC-zalo-bot-nhom.
 * Làm được mọi việc của màn Quản trị + Service Providers từ dòng lệnh, chạy lại nhiều lần không hỏng.
 *
 *   node scripts/xk/zalo-thiet-lap.js kiem                                  xem hiện trạng (chỉ đọc)
 *   node scripts/xk/zalo-thiet-lap.js bang [--dryrun]                       tạo bảng kv_zalo_usage (chỉ model này)
 *   ZALO_BOT_TOKEN='…' node scripts/xk/zalo-thiet-lap.js ma-bot --xac-nhan <tên CSDL>
 *                                                                           đặt mã bot vào provider, mode=bot
 *   node scripts/xk/zalo-thiet-lap.js mode-log --xac-nhan <tên CSDL>        provider về mode=log (giữ mã, không gửi Zalo)
 *   node scripts/xk/zalo-thiet-lap.js nhom <chat.id> [--loai basic|important|all] --xac-nhan <tên CSDL>
 *   node scripts/xk/zalo-thiet-lap.js bat --xac-nhan <tên CSDL>             bật gửi vào nhóm Zalo
 *   node scripts/xk/zalo-thiet-lap.js tat --xac-nhan <tên CSDL>             tắt (cách quay lui)
 *   node scripts/xk/zalo-thiet-lap.js gui-thu --xac-nhan <tên CSDL>         gửi một tin thử vào nhóm (tính vào số tin tháng)
 *
 * Cấu hình CSDL lấy như máy chủ (SA_CONFIG). Lệnh ghi phải có --xac-nhan đúng tên CSDL đang trỏ, để không ghi nhầm máy.
 * Mã bot chỉ đọc từ biến môi trường ZALO_BOT_TOKEN: không nhận qua tham số, không in ra, không ghi tệp. Provider lưu mã đã
 * mã hoá như khi nhập ở System → Service Providers. Máy chủ đang chạy dùng mã / mode mới ngay ở tin kế tiếp, không cần
 * khởi động lại (lib/zalo.bot so updated_at của bản ghi).
 */
const path = require('path');
const {spawnSync} = require('child_process');
const config = require('../../config');
const DB = require('../../core/db');
const Auth = require('../../core/auth');
const modulePath = require('../../core/lib/module-path');
const zalo = require('../../modules/xeca-khovan/lib/zalo');
const {SETTING, DEFAULT_ID} = require('../../modules/xeca-khovan/lib/providers');

const ADMIN = {username: 'zalo-thiet-lap', admin: true};
const ROOT = path.join(__dirname, '..', '..');

function parse(argv){
    const out = {cmd: argv[0], pos: [], flags: {}};
    for (let i = 1; i < argv.length; i++){
        const m = /^--([a-z-]+)$/.exec(argv[i]);
        if (!m){ out.pos.push(argv[i]); continue; }
        out.flags[m[1]] = m[1] === 'dryrun' ? true : argv[++i];
    }
    return out;
}

async function boot(){
    const app = {config, getContext: () => ({user: ADMIN})};
    app.auth = new Auth(app, config.security);
    app.log = require('template-core/services/logger');
    app.log.init({path: 'console', rotate: false, level: 'warn'});
    app.logger = app.log.getLogger('app');
    app.db = new DB(app);
    await app.db.connect(config.database);
    const dir = modulePath.resolve('system');
    for (const file of require(dir).models || []) app.db.register(file, require(path.join(dir, 'models', file)));
    // Lớp provider 'xeca-zalo-bot' do module đăng ký lúc máy chủ khởi động; script không nạp module nên tự đăng ký.
    require('template-core/services/providers').register_file(path.join(ROOT, 'modules/xeca-khovan/providers/zalo-bot'));
    return app.db;
}

const dbName = () => config.database.pg.database;

function requireConfirm(flags){
    if (flags['xac-nhan'] !== dbName()){
        throw new Error(`Lệnh này ghi vào CSDL "${dbName()}" (${config.database.pg.host}). Chạy lại với --xac-nhan ${dbName()}`);
    }
}

async function setting(db, id, value){
    const r = await db.pool.query('UPDATE res_setting SET _value = $2, updated_at = NOW() WHERE id = $1', [id, value]);
    if (!r.rowCount) throw new Error(`Chưa có thiết lập ${id}: khởi động máy chủ bản có nhóm Zalo một lần để module tạo thiết lập, rồi chạy lại`);
    console.log(`  ok  ${id} = ${value}`);
}

async function providerId(db){
    const r = await db.pool.query('SELECT _value FROM res_setting WHERE id = $1', [SETTING.ZALO]);
    const v = r.rowCount ? r.rows[0]._value : null;
    return v && v !== '-' ? v : DEFAULT_ID[SETTING.ZALO];
}

/** Sửa cấu hình provider: giữ mọi khoá cũ, ghi đè [patch]; ghi qua model nên cấu hình được mã hoá và máy chủ được báo đổi. */
async function patchProvider(db, patch){
    const id = await providerId(db);
    const SP = db.getModel('sys.service.provider', {user: ADMIN});
    const exist = (await db.pool.query('SELECT 1 FROM sys_service_provider WHERE id = $1', [id])).rowCount;
    if (!exist) throw new Error(`Chưa có Service Provider "${id}": khởi động máy chủ bản có nhóm Zalo một lần để module tạo bản ghi`);
    const rec = await SP._get(id);
    await SP.write({id, provider_class: rec.provider_class, name: rec.name, config: Object.assign({}, rec.config, patch)});
    return id;
}

async function kiem(db){
    console.log(`CSDL: ${dbName()} (${config.database.pg.host})`);
    const table = (await db.pool.query("SELECT to_regclass('kv_zalo_usage') AS t")).rows[0].t;
    console.log(`  bảng kv_zalo_usage : ${table ? 'có' : 'CHƯA CÓ — chạy lệnh "bang"'}`);
    const rows = (await db.pool.query("SELECT id, _value FROM res_setting WHERE id LIKE 'xeca-khovan.zalo.%' ORDER BY id")).rows;
    if (!rows.length) console.log('  thiết lập          : CHƯA CÓ — khởi động máy chủ bản có nhóm Zalo một lần');
    for (const r of rows) console.log(`  ${r.id.padEnd(30)}: ${r._value}`);
    const {id, bot} = await zalo.bot(db);
    if (!bot){ console.log(`  provider ${id}: CHƯA CÓ`); return; }
    const token = String((bot.opts && bot.opts.token) || '').trim();
    console.log(`  provider ${id}: mode=${bot.opts.mode}, mã bot ${token ? 'đã đặt' : 'chưa đặt'}`);
    if (bot.opts.mode === 'bot' && token){
        try {
            const me = await bot.getMe();
            console.log(`  getMe              : ${me.display_name || me.account_name} (${me.account_type}), vào nhóm được: ${me.can_join_groups ? 'có' : 'KHÔNG'}`);
        } catch (e){
            console.log(`  getMe              : LỖI ${e.message}`);
        }
    }
    if (table){
        const u = await zalo.usage(db);
        console.log(`  tháng ${u.month}       : đã gửi ${u.sent} / ${zalo.BASIC_MONTHLY_QUOTA} tin, lỗi ${u.failed}${u.last_error ? ` (gần nhất: ${u.last_error})` : ''}`);
    }
}

function bang(dryrun){
    const args = ['scripts/setup.js', 'db', '--sync', '-m', 'kv.zalo.usage'].concat(dryrun ? ['--dryrun'] : []);
    console.log(`$ node ${args.join(' ')}`);
    const r = spawnSync(process.execPath, args, {cwd: ROOT, stdio: 'inherit', env: process.env});
    return r.status || 0;
}

async function main(){
    const a = parse(process.argv.slice(2));
    if (!a.cmd || a.cmd === '-h' || a.cmd === '--help'){
        console.log(require('fs').readFileSync(__filename, 'utf8').split('*/')[0].replace(/^\/\*\*\n/, '').replace(/^ \* ?/gm, ''));
        return 0;
    }
    if (a.cmd === 'bang') return bang(!!a.flags.dryrun);
    const db = await boot();
    try {
        switch (a.cmd){
        case 'kiem':
            await kiem(db);
            break;
        case 'ma-bot': {
            requireConfirm(a.flags);
            const token = String(process.env.ZALO_BOT_TOKEN || '').trim();
            if (!/^\d+:\S{20,}$/.test(token)) throw new Error("Thiếu hoặc sai dạng ZALO_BOT_TOKEN (dạng '<số>:<chuỗi>'). Đặt bằng: export ZALO_BOT_TOKEN='…'");
            const id = await patchProvider(db, {mode: 'bot', token});
            console.log(`  ok  Service Provider "${id}": mode=bot, đã lưu mã bot (mã hoá). Kiểm bằng lệnh "kiem".`);
            break;
        }
        case 'mode-log': {
            requireConfirm(a.flags);
            const id = await patchProvider(db, {mode: 'log'});
            console.log(`  ok  Service Provider "${id}": mode=log — không gửi Zalo`);
            break;
        }
        case 'nhom': {
            requireConfirm(a.flags);
            const group = String(a.pos[0] || '').trim();
            if (!/^[A-Za-z0-9_-]{5,64}$/.test(group)) throw new Error('chat.id nhóm không hợp lệ (dạng zgr-…; lấy bằng scripts/xk/zalo-bot-thu.js nhom)');
            await setting(db, zalo.SETTINGS.GROUP, group);
            if (a.flags.loai){
                if (!zalo.EVENTS.includes(a.flags.loai)) throw new Error(`--loai phải là ${zalo.EVENTS.join(' | ')}`);
                await setting(db, zalo.SETTINGS.EVENTS, a.flags.loai);
            }
            break;
        }
        case 'bat':
        case 'tat':
            requireConfirm(a.flags);
            await setting(db, zalo.SETTINGS.ENABLED, a.cmd === 'bat' ? 'true' : 'false');
            break;
        case 'gui-thu': {
            requireConfirm(a.flags);
            const at = new Date().toLocaleString('vi-VN', {timeZone: 'Asia/Ho_Chi_Minh'});
            const r = await zalo.send(db, `[XECA Kho vận] Tin thử nhóm Zalo vận hành — lệnh thiết lập, ${at}`, {kind: 'test', force: true});
            if (r.skipped) throw new Error(`Không gửi: ${r.skipped === 'no_group' ? 'chưa đặt chat.id nhóm (lệnh "nhom")' : 'chưa có provider'}`);
            if (r.error) throw new Error(`Zalo báo lỗi: ${r.error}`);
            console.log(r.mode === 'log' ? '  provider đang mode=log: chỉ ghi log, KHÔNG gửi Zalo' : `  ok  đã gửi ${r.sent} tin — mở nhóm Zalo để xem`);
            break;
        }
        default:
            throw new Error(`Lệnh lạ: ${a.cmd}. Xem: node scripts/xk/zalo-thiet-lap.js --help`);
        }
    } finally {
        await db.pool.end().catch(() => {});
        if (db.redis) db.redis.disconnect();
        if (db.sub) db.sub.disconnect();
    }
    return 0;
}

main().then(code => process.exit(code), e => { console.error('Lỗi:', e.message); process.exit(1); });
