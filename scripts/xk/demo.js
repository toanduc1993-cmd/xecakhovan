/**
 * Tạo tài khoản demo cho mỗi role mặc định của XECA Kho vận (ADR XK-0009, SPEC §8b.4).
 *
 *   node scripts/xk/demo.js [--yes] [--password <mk>] [--hub <MÃ_KHO>] [--prefix demo] [--reset]
 *
 * 1. Kiểm tra role: chuyển quyền cũ, tạo role mặc định còn thiếu / bổ sung quyền thiếu (giống install() của module).
 * 2. Mỗi role một tài khoản `<prefix>.<tên>` (vd demo.taixe-doitac). Đã có thì chỉ gán thêm role nếu thiếu, bật lại nếu đang tắt;
 *    `--reset` đặt lại mật khẩu. Tài xế được thêm bản ghi tp_driver.
 * 3. `--hub <MÃ_KHO>`: gán vận hành đối tác + tài xế đối tác demo vào kho trung chuyển đó (kv_hub_user — SPEC §2c).
 *
 * Mật khẩu: `--password` dùng chung (phải qua chính sách mật khẩu), bỏ trống thì sinh ngẫu nhiên — chỉ in ra một lần.
 * DB không có hậu tố _test thì phải thêm `--yes` (DB dev dùng chung — CLAUDE.md).
 */
const crypto = require('crypto');
const path = require('path');
const config = require('../../config');
const DB = require('../../core/db');
const Auth = require('../../core/auth');
const {DEFAULT_ROLES, ensureRoles, migrateLegacyGrants} = require('../../modules/xeca-khovan/lib/roles');

// Tên ngắn của tài khoản demo theo role; role không có trong bảng thì dùng thứ tự.
const SLUG = {
    'XECA - Vận hành XECA': 'vanhanh-xeca',
    'XECA - Vận hành đối tác': 'vanhanh-doitac',
    'XECA - Tài xế XECA': 'taixe-xeca',
    'XECA - Tài xế đối tác': 'taixe-doitac',
    'XECA - Lilog BTCOM': 'lilog',
    'XECA - Quản trị': 'quantri',
};
const DRIVER_ROLES = ['XECA - Tài xế XECA', 'XECA - Tài xế đối tác'];
// Người của đối tác — gán vào kho trung chuyển khi có --hub.
const PARTNER_ROLES = ['XECA - Vận hành đối tác', 'XECA - Tài xế đối tác'];

function parseArgs(argv){
    const out = {yes: false, reset: false, prefix: 'demo', password: null, hub: null};
    for (let i = 0; i < argv.length; i++){
        const a = argv[i];
        if (a === '--yes') out.yes = true;
        else if (a === '--reset') out.reset = true;
        else if (a === '--prefix') out.prefix = argv[++i];
        else if (a === '--password') out.password = argv[++i];
        else if (a === '--hub') out.hub = argv[++i];
        else if (a === '-h' || a === '--help'){ out.help = true; }
        else throw new Error(`Tham số lạ: ${a}`);
    }
    if (!/^[a-z0-9_-]+$/i.test(out.prefix || '')) throw new Error('--prefix chỉ gồm chữ, số, - _');
    return out;
}

/** Mật khẩu ngẫu nhiên 16 ký tự, đủ chữ hoa/thường/số/ký tự đặc biệt (giống `setup.js passwd`). */
function randomPassword(){
    const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnopqrstuvwxyz', '23456789', '!@#$%^&*-_=+'];
    const all = sets.join('');
    const pick = s => s[crypto.randomInt(s.length)];
    const chars = sets.map(pick);
    while (chars.length < 16) chars.push(pick(all));
    for (let i = chars.length - 1; i > 0; i--){
        const j = crypto.randomInt(i + 1);
        [chars[i], chars[j]] = [chars[j], chars[i]];
    }
    return chars.join('');
}

async function boot(){
    const app = {config, getContext: () => ({user: {username: 'script', admin: true}})};
    app.auth = new Auth(app, config.security);
    app.log = require('template-core/services/logger');
    app.log.init({path: 'console', rotate: false, level: 'warn'});
    app.logger = app.log.getLogger('app');
    app.db = new DB(app);
    await app.db.connect(config.database);
    // Model user (account + res_party + account_role) của module system: băm mật khẩu, kiểm chính sách mật khẩu.
    const sysPath = path.join(__dirname, '../../modules/system');
    for (const file of require(sysPath).models){
        app.db.register(file, require(path.join(sysPath, 'models', file)));
    }
    return app;
}

async function main(){
    const args = parseArgs(process.argv.slice(2));
    if (args.help){
        console.log(require('fs').readFileSync(__filename, 'utf8').split('*/')[0]);
        return;
    }
    const app = await boot();
    const db = app.db;
    const q = async (sql, params) => (await db.pool.query(sql, params)).rows;
    try {
        const dbName = (await q('SELECT current_database() AS d'))[0].d;
        console.log(`DB: ${dbName}`);
        if (!/_test$/.test(dbName) && !args.yes){
            throw new Error(`"${dbName}" không phải DB *_test — thêm --yes nếu chắc chắn muốn tạo tài khoản demo trên DB này`);
        }

        // 1. Role
        for (const r of await migrateLegacyGrants(db.pool)) console.log(`Chuyển quyền cũ: ${r.name}`);
        const roleStatus = await ensureRoles(db.pool);
        console.log('Role:');
        for (const r of roleStatus) console.log(`  ${r.status.padEnd(7)} ${r.name}`);

        let hubId = null;
        if (args.hub){
            const h = (await q('SELECT id, name, partner FROM kv_hub WHERE code = $1', [args.hub]))[0];
            if (!h) throw new Error(`Không có kho trung chuyển mã "${args.hub}"`);
            hubId = h.id;
            console.log(`Kho trung chuyển: ${args.hub} — ${h.partner || ''} · ${h.name}`);
        }

        // 2. Tài khoản
        const User = db.getModel('user');
        const out = [];
        for (const [i, role] of DEFAULT_ROLES.entries()){
            const roleId = (await q('SELECT id FROM role WHERE name = $1 ORDER BY id LIMIT 1', [role.name]))[0].id;
            const username = `${args.prefix}.${SLUG[role.name] || `role${i + 1}`}`;
            const name = `Demo · ${role.name.replace(/^XECA - /, '')}`;
            const found = (await q('SELECT id, party_id, active FROM account WHERE username = $1', [username]))[0];
            let password = null;
            let status;
            let account;
            if (!found){
                password = args.password || randomPassword();
                account = await User.write({username, name, password, active: true, email: `${username}@demo.local`, roles: [roleId]});
                account = (await q('SELECT id, party_id FROM account WHERE username = $1', [username]))[0];
                status = 'tạo mới';
            } else {
                account = found;
                const notes = [];
                const has = await q('SELECT 1 FROM account_role WHERE user_id = $1 AND role_id = $2', [found.id, roleId]);
                if (!has.length){
                    await q('INSERT INTO account_role (user_id, role_id) VALUES ($1, $2)', [found.id, roleId]);
                    notes.push('gán role');
                }
                if (!found.active){
                    await q('UPDATE account SET active = true, updated_at = NOW() WHERE id = $1', [found.id]);
                    notes.push('bật lại');
                }
                if (args.reset){
                    password = args.password || randomPassword();
                    await User.write({id: found.id, password, login_failure_count: 0});
                    notes.push('đặt lại mật khẩu');
                }
                status = notes.length ? `đã có (${notes.join(', ')})` : 'đã có';
            }
            if (DRIVER_ROLES.includes(role.name)){
                await q('INSERT INTO tp_driver (id) SELECT $1 WHERE NOT EXISTS (SELECT 1 FROM tp_driver WHERE id = $1)', [account.party_id]);
            }
            if (hubId && PARTNER_ROLES.includes(role.name)){
                await q(`INSERT INTO kv_hub_user (id, hub, party, created_at, updated_at) VALUES ($1, $2, $3, NOW(), NOW())
                         ON CONFLICT (hub, party) DO NOTHING`, [crypto.randomUUID(), hubId, account.party_id]);
            }
            out.push({role: role.name, username, password, status});
        }

        console.log('\nTài khoản demo:');
        for (const o of out){
            console.log(`  ${o.username.padEnd(24)} ${(o.password || '(giữ mật khẩu cũ)').padEnd(18)} ${o.role}  — ${o.status}`);
        }
        if (out.some(o => o.password)) console.log('\nMật khẩu chỉ in một lần — lưu lại ngay.');
    } finally {
        await db.disconnect();
    }
}

main().then(() => process.exit(0)).catch(e => {
    console.error('Lỗi:', e.message);
    process.exit(1);
});
