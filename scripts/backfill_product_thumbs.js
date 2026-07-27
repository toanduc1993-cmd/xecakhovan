/**
 * Sinh thumbnail cho các ảnh sản phẩm ĐÃ CÓ (upload trước khi có tính năng thumbnail).
 *
 * Tải ảnh gốc từ MinIO → thu nhỏ 400px → upload lại → cập nhật product_image.thumb_url/thumb_key
 * và đồng bộ product.thumb_image cho ảnh mặc định.
 *
 * AN TOÀN / idempotent: BỎ QUA ảnh đã có thumb_url. Chạy lại chỉ bù ảnh còn thiếu.
 * Mặc định DRY-RUN (chỉ đếm, không ghi) — chạy thật cần --apply.
 *
 *   node scripts/backfill_product_thumbs.js            # xem trước
 *   node scripts/backfill_product_thumbs.js --apply    # chạy thật
 */
const config = require('../config');
const core = require('template-core');
const DB = require('template-core/db');
const Auth = require('template-core/auth');
const Navigation = require('template-core/lib/nav');
const modules = require('template-core/module');
const logger = require('template-core/services/logger');
const { getProvider } = require('../modules/product/lib/image_storage');

const SYS = { user: { username: 'system', admin: true } };
const THUMB_PX = 400;

async function main() {
    const apply = process.argv.includes('--apply');
    const app = { config };
    app.getContext = () => undefined;
    app.attachContext = (_c, next) => next();
    process.env.NODE_ENV = config.env;
    core.current_app = app;
    app.log = logger;
    app.config.log.path = 'console';
    app.log.init(app.config.log);
    app.logger = app.log.getLogger('backfill-thumb');
    app.auth = new Auth(app, app.config.security);
    app.navigation = new Navigation();
    app.portalnav = new Navigation();
    const db = new DB(app);
    await db.connect(app.config.database);
    app.db = db;
    await modules.load(app, app.config.modules);

    const Jimp = require('jimp');
    const Image = db.getModel('product.image', SYS);
    const minio = await getProvider(db, SYS);
    if (!minio) {
        console.error('MinIO chưa cấu hình. Dừng.');
        process.exit(1);
    }

    const rows = (await db.pool.query(
        `SELECT id, product_id, url FROM product_image WHERE thumb_url IS NULL ORDER BY id`
    )).rows;
    console.log(`${rows.length} ảnh chưa có thumbnail. Chế độ: ${apply ? 'APPLY' : 'DRY-RUN'}`);
    if (!apply) {
        console.log('(chạy lại với --apply để thực hiện)');
        process.exit(0);
    }

    let done = 0, fail = 0;
    for (const r of rows) {
        try {
            const res = await fetch(r.url);
            if (!res.ok) throw new Error(`tải ảnh gốc HTTP ${res.status}`);
            const buf = Buffer.from(await res.arrayBuffer());
            const img = await Jimp.read(buf);
            const thumbBuf = await img.scaleToFit(THUMB_PX, THUMB_PX).quality(75).getBufferAsync(Jimp.MIME_JPEG);
            const thumb = await minio.putObject(r.product_id, thumbBuf, { ext: 'jpg', contentType: 'image/jpeg' });
            await Image.write({ id: r.id, thumb_url: thumb.url, thumb_key: thumb.key });
            console.log(`✓ image ${r.id} (product ${r.product_id}) → ${Math.round(thumbBuf.length / 1024)} KB`);
            done++;
        } catch (e) {
            console.log(`✗ image ${r.id}: ${e.message}`);
            fail++;
        }
    }
    // Đồng bộ product.thumb_image cho ảnh mặc định (kể cả bản ghi vừa bù thumb).
    const synced = await db.pool.query(
        `UPDATE product p SET thumb_image = i.thumb_url, updated_at = now()
         FROM product_image i
         WHERE i.product_id = p.id AND i.is_default = true AND i.thumb_url IS NOT NULL
           AND p.thumb_image IS DISTINCT FROM i.thumb_url`
    );
    console.log(`\nDone: ${done} thumbnail, ${fail} lỗi. Đồng bộ product.thumb_image: ${synced.rowCount} SP.`);
    process.exit(0);
}

main().catch((e) => { console.error('Fatal:', e.message, e.stack); process.exit(1); });
