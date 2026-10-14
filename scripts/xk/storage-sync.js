/**
 * Đẩy file người dùng đang nằm trên đĩa local lên object storage của Service Provider `file-storage`
 * (ADR XK-0007, SPEC-xeca-khovan-v1 §10.7). Chạy TRƯỚC hoặc NGAY SAU khi tạo provider trên một DB đã có file.
 *
 *   node scripts/xk/storage-sync.js [--dryrun]
 *
 * - Thư mục: public/attachments, public/content, assets/print-templates.
 * - Bỏ qua object đã có cùng kích thước → chạy lại nhiều lần an toàn.
 * - Không xoá file local (route /attachments vẫn ưu tiên file local nếu còn).
 */
const path = require('path');
const fs = require('fs-extra');
const config = require('../../config');
const DB = require('../../core/db');
const Auth = require('../../core/auth');
const ObjectStorage = require('../../modules/system/providers/object-storage');
const {PROVIDER_ID, contentTypeOf} = require('../../core/services/storage');

const APP_DIR = path.resolve(__dirname, '../..');
const SOURCES = [
    {dir: path.join(APP_DIR, 'public/attachments'), prefix: 'attachments/'},
    {dir: path.join(APP_DIR, 'public/content'), prefix: 'content/'},
    {dir: path.join(APP_DIR, 'assets/print-templates'), prefix: 'print-templates/'},
];
const CONCURRENCY = 4;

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

async function* walk(dir){
    if (!(await fs.pathExists(dir))) return;
    for (const ent of await fs.readdir(dir, {withFileTypes: true})){
        const full = path.join(dir, ent.name);
        if (ent.isDirectory()) yield* walk(full);
        else if (ent.isFile()) yield full;
    }
}

async function main(){
    const dryrun = process.argv.includes('--dryrun');
    const app = await boot();
    const stats = {uploaded: 0, skipped: 0, failed: 0};
    try {
        const rs = await app.db.pool.query('SELECT config FROM sys_service_provider WHERE id = $1', [PROVIDER_ID]);
        if (!rs.rowCount) throw new Error(`Chưa có Service Provider "${PROVIDER_ID}" (class object-storage)`);
        const cfg = JSON.parse(app.db.getModel('sys.service.provider').decipher(rs.rows[0].config));
        const remote = new ObjectStorage(cfg);
        if (!remote.isConfigured()) throw new Error(`Service Provider "${PROVIDER_ID}" chưa cấu hình đủ`);
        console.log(`Đích: ${remote.opts.driver} bucket=${remote.opts.bucket} prefix=${remote.opts.prefix || '(trống)'}${dryrun ? ' — DRYRUN' : ''}`);

        const queue = [];
        for (const src of SOURCES){
            for await (const file of walk(src.dir)){
                queue.push({file, key: src.prefix + path.relative(src.dir, file).split(path.sep).join('/')});
            }
        }
        console.log(`Tìm thấy ${queue.length} file`);

        let i = 0;
        async function worker(){
            while (i < queue.length){
                const {file, key} = queue[i++];
                try {
                    const size = (await fs.stat(file)).size;
                    const st = await remote.stat(key);
                    if (st && st.size === size){
                        stats.skipped++;
                        continue;
                    }
                    if (!dryrun) await remote.put(key, fs.createReadStream(file), size, contentTypeOf(key));
                    stats.uploaded++;
                } catch (e) {
                    stats.failed++;
                    console.error(`Lỗi ${key}: ${e.message}`);
                }
            }
        }
        await Promise.all(Array.from({length: CONCURRENCY}, worker));
        console.log(`${dryrun ? 'Sẽ đẩy' : 'Đã đẩy'}=${stats.uploaded} bỏ qua=${stats.skipped} lỗi=${stats.failed}`);
        if (stats.failed) process.exitCode = 1;
    } finally {
        await app.db.disconnect();
    }
}

main().then(() => process.exit(process.exitCode || 0)).catch(e => {
    console.error('Lỗi:', e.message);
    process.exit(1);
});
